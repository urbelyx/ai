// Запуск помощника: забирает у ядра обезличенные тексты и возвращает ярлыки.
import { readConfig } from './config.ts';
import { coreClient } from './core.ts';
import { balanceForever, houseForever, suggestForever, workForever, type Log, type WorkerDeps } from './worker.ts';

const log: Log = { warn: (m) => process.stderr.write(`${new Date().toISOString()} ${m}\n`) };
const cfg = readConfig();
const stop = new AbortController();
/** Столько при остановке доводим взятые запросы; новых не берём. Docker через 10 секунд убивает. */
const FINISH_MS = 8000;
log.warn(`помощник: модель ${cfg.model}, одновременно ${cfg.parallel}, подсказки ${cfg.suggest ? 'включены' : 'выключены'}`);
const deps: WorkerDeps = {
  core: coreClient(cfg.coreUrl, cfg.coreKey), provider: cfg, timeoutMs: cfg.timeoutMs, houseTimeoutMs: cfg.houseTimeoutMs, parallel: cfg.parallel, log,
};
const work = [workForever(deps, stop.signal), houseForever(deps, stop.signal), balanceForever(deps, stop.signal), ...(cfg.suggest ? [suggestForever(deps, stop.signal)] : [])];
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    stop.abort();
    setTimeout(() => process.exit(0), FINISH_MS).unref();
    void Promise.allSettled(work).then(() => process.exit(0));
  });
}
