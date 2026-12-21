// Доля правильных разборов на проверочном наборе (eval/phrases.tsv, тексты выдуманы): только правила и правила + помощник.
// Использует настоящий код ядра (фильтр, правила, пороги) из папки server, переданной вторым аргументом.
// 1) node --experimental-strip-types eval/score.ts prepare ../server  → eval/requests.jsonl (текст уже обезличен фильтром ядра)
// 2) node dist/eval.js eval/requests.jsonl eval/answers.jsonl          (нужны AI_URL, AI_KEY, AI_MODEL)
// 3) node --experimental-strip-types eval/score.ts score ../server eval/answers.jsonl
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [mode, server, answersFile] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const S = (p: string) => resolve(server!, 'src/modules', p);
const { handle } = await import(S('channel/service/engine.ts'));
const { emptyState } = await import(S('channel/service/types.ts'));
const { fakePorts } = await import(S('channel/tests/fake-ports.ts'));
const { prepareForAssistant } = await import(S('channel/service/privacy.ts'));
const { INTENT_LABELS } = await import(S('channel/service/assist.ts'));
const { PROBLEM_KINDS } = await import(S('channel/service/problem-words.ts'));
const { RULE_CODES } = await import(S('reference/index.ts'));

type Row = { id: string; text: string; want: string; code: string | null };
const rows: Row[] = readFileSync(join(here, 'phrases.tsv'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'))
  .map((l, i) => { const [text, want, code] = l.split('\t'); return { id: `p${String(i + 1).padStart(3, '0')}`, text: text!, want: want!, code: code === '-' ? null : code! }; });

const REF_TITLES: Record<string, string> = {
  intercom: 'Домофон: ремонт трубки, ключи (другая организация)', meter_readings: 'Как передать показания счётчиков', meter_replace: 'Замена и поверка счётчиков',
  recalculation: 'Перерасчёт', documents: 'Справки и выписки (состав семьи)', capremont: 'Капитальный ремонт', garbage: 'Вывоз мусора, контейнеры, крупногабарит',
  heating_season: 'Когда включат или отключат отопление', water_outage: 'Плановое отключение воды: когда дадут', billing: 'Квитанции, оплата, долг, тарифы',
  office_hours: 'Часы работы ИРКЦ', jeu_contacts: 'Телефон и адрес своего ЖЭУ', emergency_phones: 'Аварийные телефоны', inspector: 'Контролёр, проверяющий от организации',
  bot_help: 'Что умеет бот, как подать заявку',
};
const labels = {
  intents: INTENT_LABELS, problems: Object.keys(PROBLEM_KINDS).map((code) => ({ code, title: PROBLEM_KINDS[code].title })),
  references: RULE_CODES.filter((c: string) => REF_TITLES[c]).map((code: string) => ({ code, title: REF_TITLES[code] })),
};

if (mode === 'prepare') {
  let refused = 0;
  const out = rows.flatMap((r) => {
    const p = prepareForAssistant(r.text, ['выдуманная', 'примерный']);
    if (!p.ok) { refused++; return []; }
    return [JSON.stringify({ id: r.id, text: p.text, ...labels })];
  });
  writeFileSync(join(here, 'requests.jsonl'), out.join('\n') + '\n');
  console.log(`фраз ${rows.length}, в помощник ${out.length}, отказ фильтра ${refused}`);
  process.exit(0);
}

/** Повторяет проверку ядра (assist.ts checkLabels): только коды из списков. */
function hintOf(a: { ok: boolean; result?: { intent: string; problem: string | null; hazard: boolean; reference: string | null; confidence: number } } | undefined) {
  if (!a?.ok || !a.result) return null;
  const r = a.result;
  if (!labels.intents.some((l: { code: string }) => l.code === r.intent)) return null;
  if (r.problem && !(r.problem in PROBLEM_KINDS)) return null;
  if (r.reference && !labels.references.some((l: { code: string }) => l.code === r.reference)) return null;
  return { ...r, problem: r.intent === 'problem' ? r.problem : null, reference: r.intent === 'question' ? r.reference : null };
}

/** Что сделал бот на первое сообщение. */
async function act(text: string, hint: unknown) {
  const ports = fakePorts(RULE_CODES);
  const o = await handle(ports, emptyState(), { phone: null, lastAddress: null }, { kind: 'text', text, hint });
  const first = o.replies[0]?.text ?? '';
  if (o.state.draft) return { act: 'problem', code: o.state.draft.kind as string | null, byAi: Boolean(o.state.draft.kindByAi) };
  const ref = first.match(/^Ответ темы (\w+)/u);
  if (ref) return { act: ref[1] === 'thanks' ? 'thanks' : 'question', code: ref[1] === 'thanks' ? null : ref[1]! };
  if (/^У вас пока нет заявок|^Ваши заявки|^Последние заявки/u.test(first)) return { act: 'status', code: null };
  if (/Чат ведёт бот/u.test(first)) return { act: 'human', code: null };
  if (/спасибо|рады|пожалуйста/iu.test(first)) return { act: 'thanks', code: null };
  return { act: 'other', code: null, reply: first.slice(0, 60) };
}

const right = (r: Row, a: { act: string; code: string | null }) => {
  if (r.want === 'thanks' || r.want === 'other') return a.act === 'thanks' || a.act === 'other';
  if (a.act !== r.want) return false;
  return r.want === 'problem' || r.want === 'question' ? a.code === r.code : true;
};

const answers = new Map<string, unknown>();
if (answersFile && existsSync(answersFile)) for (const l of readFileSync(answersFile, 'utf8').split('\n').filter(Boolean)) { const a = JSON.parse(l); answers.set(a.id, a); }
let rulesOk = 0; let aiOk = 0; let fixed = 0; let broke = 0;
const lines: string[] = [];
for (const r of rows) {
  const a1 = await act(r.text, null);
  const h = hintOf(answers.get(r.id) as never);
  const a2 = answers.size ? await act(r.text, h) : a1;
  const ok1 = right(r, a1); const ok2 = right(r, a2);
  rulesOk += +ok1; aiOk += +ok2; fixed += +(!ok1 && ok2); broke += +(ok1 && !ok2);
  if (!ok1 || !ok2) lines.push(`${ok1 ? '+' : '-'}${ok2 ? '+' : '-'} ${r.text} | ждали ${r.want}/${r.code ?? '-'} | правила ${a1.act}/${a1.code ?? '-'} | с ИИ ${a2.act}/${a2.code ?? '-'}${h ? ` (ИИ: ${h.intent}/${h.problem ?? h.reference ?? '-'} ${h.confidence})` : ' (ИИ: нет ответа)'}`);
}
const pct = (n: number) => `${((100 * n) / rows.length).toFixed(1)} %`;
console.log(`Фраз: ${rows.length}. Только правила: ${rulesOk} верно (${pct(rulesOk)}).${answers.size ? ` С ИИ: ${aiOk} верно (${pct(aiOk)}); ИИ исправил ${fixed}, испортил ${broke}.` : ''}`);
console.log(lines.join('\n'));
