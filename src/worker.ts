// Цикл помощника: длинный опрос ядра → вызовы ИИ-сервиса (не больше parallel одновременно) → ответы ядру.
import type { CoreClient } from './core.ts';
import { balance, type ProviderSettings } from './provider.ts';
import { chooseWorkType } from './suggest.ts';
import type { AiAnswer, AiRequest, HouseBatch, HouseResult } from './types.ts';
import { readHouse, understand } from './understand.ts';

export interface Log {
  warn(message: string): void;
}

export interface WorkerDeps {
  core: CoreClient;
  provider: ProviderSettings;
  timeoutMs: number;
  /** Домовой чат никого не задерживает — ждём дольше. */
  houseTimeoutMs?: number;
  parallel: number;
  log: Log;
  f?: typeof fetch;
}

/** Выполнить пачку запросов. В журнал — только номер запроса, итог и время, без текста. */
export async function runBatch(d: WorkerDeps, items: AiRequest[]): Promise<AiAnswer[]> {
  const out: AiAnswer[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      const r = items[i]!;
      const a = await understand(d.provider, r, d.timeoutMs, d.f);
      out[i] = a;
      try {
        const accepted = await d.core.answer(r.id, a);
        d.log.warn(`запрос ${r.id}: ${a.ok ? 'ok' : a.error} ${a.latencyMs ?? '-'} мс${accepted ? '' : ', не нужен'}`);
      } catch (e) {
        d.log.warn(`запрос ${r.id}: ответ ядру не ушёл (${e instanceof Error ? e.message : 'ошибка'})`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(d.parallel, items.length) }, lane));
  return out;
}

/** Одна пачка домового чата. В журнал — без текста. */
export async function runHouse(d: WorkerDeps, b: HouseBatch): Promise<AiAnswer<HouseResult>> {
  const a = await readHouse(d.provider, b, d.houseTimeoutMs ?? d.timeoutMs, d.f);
  const accepted = await d.core.answerHouse(b.id, a);
  d.log.warn(`домовой чат ${b.id}: ${a.ok ? 'ok' : a.error} ${a.latencyMs ?? '-'} мс, сообщений ${b.messages.length}${accepted ? '' : ', не принят'}`);
  return a;
}

/** Жители в личных диалогах: первая очередь, они ждут ответа. */
export const workForever = (d: WorkerDeps, stop: AbortSignal) =>
  loop(d.log, stop, async () => {
    const items = await d.core.take(25, d.parallel, stop);
    if (items.length > 0) await runBatch(d, items);
  });

/** Домовые чаты: отдельный цикл по одной пачке, чтобы чаты не задерживали личные диалоги. */
export const houseForever = (d: WorkerDeps, stop: AbortSignal) =>
  loop(d.log, stop, async () => {
    for (const b of await d.core.takeHouse(25, stop)) await runHouse(d, b);
  });

const SUGGEST_AT_ONCE = 10;
const SUGGEST_EVERY_MS = 30_000;

/**
 * Одна пачка заявок без вида работ, с номера after. Ответ — откуда продолжать. Сервис недоступен — ошибка: ту же пачку возьмём позже,
 * ядро уже подсказанное второй раз не отдаёт. Непонятный ответ на одну заявку остальных не держит: вид выберет человек.
 */
export async function runSuggest(d: WorkerDeps, after: number, stop?: AbortSignal): Promise<number> {
  const { items, workTypes, next } = await d.core.tasks(after, SUGGEST_AT_ONCE);
  for (const t of items) {
    if (stop?.aborted) return after;
    const a = await chooseWorkType(d.provider, t, workTypes, d.timeoutMs, d.f);
    // Не записался расход — дальше не идём: иначе предел на сутки не сработает.
    await d.core.usage({ ok: a.ok, error: a.error, inputTokens: a.inputTokens, outputTokens: a.outputTokens });
    if (!a.ok && a.error !== 'bad_response' && a.error !== 'bad_request') throw new Error(`подсказки: ИИ-сервис не ответил (${a.error})`);
    const chosen = a.result?.workTypeId;
    const made = chosen ? await d.core.suggest(t.taskId, chosen) : false;
    d.log.warn(`заявка ${t.taskId}: ${a.ok ? (made ? 'подсказка создана' : 'подсказать нечего') : a.error} ${a.latencyMs ?? '-'} мс`);
  }
  return next;
}

/** Подсказки не срочные: отдельный цикл по одной заявке, жителей не задерживает. Галочка выключена или предел расхода исчерпан — ядро отдаёт пусто. */
export function suggestForever(d: WorkerDeps, stop: AbortSignal): Promise<void> {
  let after = 0;
  return loop(d.log, stop, async () => {
    const next = await runSuggest(d, after, stop);
    if (next === after) await rest(SUGGEST_EVERY_MS, stop);
    after = next;
  });
}

const BALANCE_EVERY_MS = 15 * 60_000;

export async function runBalance(d: WorkerDeps, stop?: AbortSignal): Promise<void> {
  const left = await balance(d.provider, d.timeoutMs, d.f, stop);
  if (left !== undefined) await d.core.balance(left);
}

/** Остаток у ИИ-сервиса — ядру, чтобы администратор узнал о конце лимита заранее. Сервис не отдаёт остаток — молчим. */
export const balanceForever = (d: WorkerDeps, stop: AbortSignal) =>
  loop(d.log, stop, async () => {
    await runBalance(d, stop).catch((e: unknown) => d.log.warn(e instanceof Error ? e.message : 'ядро: ошибка'));
    await rest(BALANCE_EVERY_MS, stop);
  });

/** Пауза, которую прерывает остановка. */
const rest = (ms: number, stop: AbortSignal) => new Promise<void>((go) => {
  if (stop.aborted) return go();
  const done = () => {
    clearTimeout(timer);
    stop.removeEventListener('abort', done);
    go();
  };
  const timer = setTimeout(done, ms);
  stop.addEventListener('abort', done);
});

/** Остановка прерывает ожидание, а взятое у ядра доводится до ответа: иначе житель ждал бы его до конца срока. */
async function loop(log: Log, stop: AbortSignal, step: () => Promise<void>): Promise<void> {
  let pause = 1000;
  while (!stop.aborted) {
    try {
      await step();
      pause = 1000;
    } catch (e) {
      if (stop.aborted) return;
      log.warn(e instanceof Error ? e.message : 'ядро: ошибка');
      await rest(pause, stop);
      pause = Math.min(pause * 2, 30_000);
    }
  }
}
