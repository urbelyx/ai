// Точность подсказок вида работ (src/suggest.ts) на выдуманных фразах eval/phrases.tsv, без ядра и без заявок.
// node --experimental-strip-types eval/suggest.ts ../server [виды.tsv] [фразы.tsv]   (нужны AI_URL, AI_KEY, AI_MODEL)
// Считает: верно, неверно, промолчал, лишняя подсказка (там, где верного вида в списке нет). Лишняя и неверная хуже молчания.
// «Лишняя» — для разбора глазами: у фраз без кода («розетка не работает») подсказка бывает и уместной.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAiConfig } from '../src/config.ts';
import { chooseWorkType } from '../src/suggest.ts';

const here = dirname(fileURLToPath(import.meta.url));
const [server, typesFile = join(here, 'work-types.tsv'), phrasesFile = join(here, 'phrases.tsv')] = process.argv.slice(2);
if (!server) throw new Error('Использование: node --experimental-strip-types eval/suggest.ts <папка server> [виды.tsv] [фразы.tsv]');
const { prepareForAssistant } = await import(resolve(server, 'src/modules/channel/service/privacy.ts'));
const table = (file: string) => readFileSync(file, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));

/** Вид неисправности → подходящие виды работ, как в словаре бота (infra, irkc-messenger-topics.sql). Нет в списке — верно промолчать. */
const FITS: Record<string, string[]> = {
  explosion: ['emergency'], gas: ['emergency'], sewer_blockage: ['sewer'], roof_leak: ['roof'], no_heating: ['heating'], weak_heating: ['heating'],
  no_electricity: ['power'], electrical_fault: ['power'], stairway_light: ['power'], no_hot_water: ['gvs'], no_water: ['hvs'],
  pipe_leak: ['heating', 'gvs', 'hvs', 'sewer'],
};
/** Для них молчание тоже верно: что именно течёт, из слов бывает не видно. */
const MAY_BE_SILENT = new Set(['pipe_leak']);

const types = table(typesFile).map(([id, title]) => ({ id: id!, title: title! }));
const missing = [...new Set(Object.values(FITS).flat())].filter((c) => !types.some((t) => t.id === c));
if (missing.length) throw new Error(`В списке видов работ нет кодов: ${missing.join(', ')}`);
const cfg = readAiConfig();
const rows = table(phrasesFile).filter((r) => r[1] === 'problem');
const count: Record<string, number> = { верно: 0, неверно: 0, промолчал: 0, лишняя: 0, 'верно промолчал': 0, 'нет ответа': 0, 'отказ фильтра': 0 };

function verdict(code: string, got: string | null): string {
  const fits = FITS[code];
  if (!fits) return got ? 'лишняя' : 'верно промолчал';
  if (got) return fits.includes(got) ? 'верно' : 'неверно';
  return MAY_BE_SILENT.has(code) ? 'верно промолчал' : 'промолчал';
}

async function one([text, , code]: string[]): Promise<void> {
  const p = prepareForAssistant(text!, ['выдуманная', 'примерный']);
  let v = 'отказ фильтра';
  let got: string | null = null;
  if (p.ok) {
    const a = await chooseWorkType(cfg, { taskId: 'eval', text: p.text }, types, cfg.timeoutMs);
    got = a.ok && a.result ? a.result.workTypeId : null;
    v = a.ok && a.result ? verdict(code!, got) : 'нет ответа';
  }
  count[v]!++;
  if (['неверно', 'лишняя', 'промолчал', 'нет ответа'].includes(v)) console.log(`${v}\t${text}\tждали ${FITS[code!]?.join('/') ?? 'молчание'}\tполучили ${got ?? 'молчание'}`);
}

const queue = [...rows];
await Promise.all(Array.from({ length: 4 }, async () => { for (let r = queue.shift(); r; r = queue.shift()) await one(r); }));
const shown = count['верно']! + count['неверно']! + count['лишняя']!;
console.log(`\nфраз ${rows.length}: ${Object.entries(count).map(([k, n]) => `${k} ${n}`).join(', ')}`);
console.log(`показал подсказок ${shown}, из них верных ${shown ? Math.round((count['верно']! * 1000) / shown) / 10 : 0} %`);
