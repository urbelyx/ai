// Цикл помощника: длинный опрос ядра → вызовы ИИ-сервиса (не больше parallel одновременно) → ответы ядру.
import type { CoreClient } from './core.ts';
import type { ProviderSettings } from './provider.ts';
import type { AiAnswer, AiRequest } from './types.ts';
import { understand } from './understand.ts';

export interface Log {
  warn(message: string): void;
}

export interface WorkerDeps {
  core: CoreClient;
  provider: ProviderSettings;
  timeoutMs: number;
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

export async function workForever(d: WorkerDeps, stop: AbortSignal): Promise<void> {
  let pause = 1000;
  while (!stop.aborted) {
    try {
      const items = await d.core.take(25, d.parallel);
      if (items.length > 0) await runBatch(d, items);
      pause = 1000;
    } catch (e) {
      d.log.warn(e instanceof Error ? e.message : 'ядро: ошибка');
      await new Promise((r) => setTimeout(r, pause));
      pause = Math.min(pause * 2, 30_000);
    }
  }
}
