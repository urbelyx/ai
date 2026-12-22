// Цикл помощника: длинный опрос ядра → вызовы ИИ-сервиса (не больше parallel одновременно) → ответы ядру.
import type { CoreClient } from './core.ts';
import type { ProviderSettings } from './provider.ts';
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
    const items = await d.core.take(25, d.parallel);
    if (items.length > 0) await runBatch(d, items);
  });

/** Домовые чаты: отдельный цикл по одной пачке, чтобы чаты не задерживали личные диалоги. */
export const houseForever = (d: WorkerDeps, stop: AbortSignal) =>
  loop(d.log, stop, async () => {
    for (const b of await d.core.takeHouse(25)) await runHouse(d, b);
  });

async function loop(log: Log, stop: AbortSignal, step: () => Promise<void>): Promise<void> {
  let pause = 1000;
  while (!stop.aborted) {
    try {
      await step();
      pause = 1000;
    } catch (e) {
      log.warn(e instanceof Error ? e.message : 'ядро: ошибка');
      await new Promise((r) => setTimeout(r, pause));
      pause = Math.min(pause * 2, 30_000);
    }
  }
}
