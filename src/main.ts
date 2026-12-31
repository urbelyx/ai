// Запуск помощника: забирает у ядра обезличенные тексты и возвращает ярлыки.
import { readConfig } from './config.ts';
import { coreClient } from './core.ts';
import { houseForever, suggestForever, workForever, type Log, type WorkerDeps } from './worker.ts';

const log: Log = { warn: (m) => process.stderr.write(`${new Date().toISOString()} ${m}\n`) };
const cfg = readConfig();
const stop = new AbortController();
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    stop.abort();
    setTimeout(() => process.exit(0), 500).unref();
  });
}
log.warn(`помощник: модель ${cfg.model}, одновременно ${cfg.parallel}`);
const deps: WorkerDeps = {
  core: coreClient(cfg.coreUrl, cfg.coreKey), provider: cfg, timeoutMs: cfg.timeoutMs, houseTimeoutMs: cfg.houseTimeoutMs, parallel: cfg.parallel, log,
};
void workForever(deps, stop.signal);
void houseForever(deps, stop.signal);
void suggestForever(deps, stop.signal);
