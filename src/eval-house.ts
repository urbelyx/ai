// Проверка домовых чатов без ядра: node dist/eval-house.js <пачки.jsonl> <ответы.jsonl>. Данные — только выдуманные.
import { readFileSync, writeFileSync } from 'node:fs';
import { readAiConfig } from './config.ts';
import type { HouseBatch } from './types.ts';
import { readHouse } from './understand.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Использование: node dist/eval-house.js <пачки.jsonl> <ответы.jsonl>');
const cfg = readAiConfig();
const batches = readFileSync(input, 'utf8').split('\n').filter(Boolean).map((l) => ({ ...(JSON.parse(l) as HouseBatch), deadlineAt: '9999-01-01T00:00:00Z' }));
const out: string[] = new Array(batches.length);
let next = 0;
const lane = async () => {
  while (next < batches.length) {
    const i = next++;
    // Как в ядре: сбой сервиса — та же пачка ещё раз, всего до трёх попыток.
    let a = await readHouse(cfg, batches[i]!, cfg.houseTimeoutMs);
    for (let n = 1; n < 3 && !a.ok; n++) a = await readHouse(cfg, batches[i]!, cfg.houseTimeoutMs);
    out[i] = JSON.stringify({ id: batches[i]!.id, ...a });
    process.stderr.write(`${batches[i]!.id}: ${a.ok ? 'ok' : a.error} ${a.latencyMs ?? '-'} мс\n`);
  }
};
await Promise.all(Array.from({ length: 4 }, lane));
writeFileSync(output, `${out.join('\n')}\n`);
