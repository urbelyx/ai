// Проверка на наборе фраз без ядра: node dist/eval.js <запросы.jsonl> <ответы.jsonl>.
// Вход — строки {id, text, intents, problems, references} (текст уже обезличен ядром), выход — {id, ...ответ}.
// Ключ и модель — из окружения (AI_URL, AI_KEY, AI_MODEL). Данные — только выдуманные.
import { readFileSync, writeFileSync } from 'node:fs';
import { readAiConfig } from './config.ts';
import { runBatch, type WorkerDeps } from './worker.ts';
import type { AiAnswer, AiRequest } from './types.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Использование: node dist/eval.js <запросы.jsonl> <ответы.jsonl>');
const cfg = readAiConfig();
const items = readFileSync(input, 'utf8').split('\n').filter(Boolean)
  .map((l) => ({ ...(JSON.parse(l) as AiRequest), purpose: 'resident_text' as const, deadlineAt: '9999-01-01T00:00:00Z' }));
const answers = new Map<string, AiAnswer>();
const deps: WorkerDeps = {
  core: { take: async () => [], answer: async (id, a) => (answers.set(id, a), true), takeHouse: async () => [], answerHouse: async () => true, tasks: async () => ({ items: [], workTypes: [], next: 0 }), suggest: async () => false, usage: async () => undefined, balance: async () => undefined },
  provider: cfg, timeoutMs: cfg.timeoutMs, parallel: 4, log: { warn: (m) => process.stderr.write(`${m}\n`) },
};
await runBatch(deps, items);
writeFileSync(output, items.map((r) => JSON.stringify({ id: r.id, ...answers.get(r.id) })).join('\n') + '\n');
const ok = [...answers.values()].filter((a) => a.ok);
const ms = ok.map((a) => a.latencyMs ?? 0).sort((a, b) => a - b);
process.stderr.write(`готово: ${ok.length} из ${items.length} ответов, время средн. ${Math.round(ms.reduce((s, x) => s + x, 0) / (ms.length || 1))} мс, макс. ${ms.at(-1) ?? 0} мс\n`);
