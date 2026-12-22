// Выдуманные домовые чаты (eval/house-chats.json) через настоящий код ядра: фильтр, темы, пороги (3 жителя, при опасности 2).
// prepare <server> — пачки для помощника; score <server> [ответы.jsonl] — где задача создана верно: правила и помощник.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [mode, server, answersFile] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const S = (p: string) => resolve(server!, 'src/modules/channel/service', p);
const { prepareMessage, prepareSummary } = await import(S('house-chat/text.ts'));
const { decide, fold } = await import(S('house-chat/fold.ts'));
const { rulesResult } = await import(S('house-chat/rules.ts'));
const { PROBLEM_LABELS, ZONES } = await import(S('house-chat/labels.ts'));
const { checkResult } = await import(S('house-chat/batches.ts'));
type Chat = { name: string; want: string[]; chat: [string, string][] };
type Topic = { problem: string | null; summary: string; hazard: boolean };
const chats: Chat[] = JSON.parse(readFileSync(join(here, 'house-chats.json'), 'utf8'));
const zones = Object.entries(ZONES).map(([code, title]) => ({ code, title }));

const messagesOf = (c: Chat) => {
  const kept = c.chat.flatMap(([who, raw]) => { const text = prepareMessage(raw, []); return text ? [{ who, text }] : []; });
  const names = [...new Set(kept.map((m) => m.who))];
  return kept.map((m, i) => ({ n: i + 1, key: m.who, author: `Ж${names.indexOf(m.who) + 1}`, text: m.text as string }));
};

if (mode === 'prepare') {
  const lines = chats.map((c, i) => JSON.stringify({
    id: `h${i + 1}`, topics: [], problems: PROBLEM_LABELS, zones, messages: messagesOf(c).map(({ n, author, text }) => ({ n, author, text })),
  }));
  writeFileSync(join(here, 'house-batches.jsonl'), `${lines.join('\n')}\n`);
  console.log(`чатов ${chats.length}, сообщений ${chats.reduce((n, c) => n + c.chat.length, 0)}, после фильтра ${chats.reduce((n, c) => n + messagesOf(c).length, 0)}`);
  process.exit(0);
}

const cfg = { houseChatReporters: 3, houseChatHazardReporters: 2, houseChatWindowMinutes: 120, houseChatDailyTasks: 3 };
const now = Date.now();
function tasksOf(c: Chat, result: unknown): Topic[] {
  const topics = fold(new Map(), messagesOf(c).map((m) => ({ n: m.n, key: m.key, at: now })), result, now);
  return topics.filter((t: { status: string }) => t.status === 'open' && decide(t, cfg, 0, now) === 'create');
}
const label = (p: string | null) => (p === 'no_heating' || p === 'weak_heating' ? 'heating' : (p ?? 'other'));
const right = (want: string[], got: Topic[]) => JSON.stringify([...want].sort()) === JSON.stringify(got.map((t) => label(t.problem)).sort());

const answers = new Map<string, { ok: boolean; result?: unknown }>();
if (answersFile && existsSync(answersFile)) for (const l of readFileSync(answersFile, 'utf8').split('\n').filter(Boolean)) { const a = JSON.parse(l); answers.set(a.id, a); }
const score = { rules: 0, ai: 0, falseTasks: 0, missed: 0, none: 0 };
chats.forEach((c, i) => {
  const byRules = tasksOf(c, rulesResult(messagesOf(c).map(({ n, text }) => ({ n, text })), new Map()));
  score.rules += +right(c.want, byRules);
  const a = answers.get(`h${i + 1}`);
  const checked = a?.ok ? checkResult(a.result, messagesOf(c).length, new Map()) : null;
  const byAi = checked ? tasksOf(c, checked) : [];
  if (!checked) score.none += 1;
  const ok = checked ? right(c.want, byAi) : false;
  score.ai += +ok;
  if (checked && byAi.length > c.want.length) score.falseTasks += 1;
  if (checked && byAi.length < c.want.length) score.missed += 1;
  const show = (l: Topic[]) => l.map((t) => `${label(t.problem)}${t.hazard ? '!' : ''}${t.summary ? ` «${prepareSummary(t.summary, []) ?? '—'}»` : ''}`).join('; ') || 'нет';
  if (!right(c.want, byRules) || (answers.size && !ok)) console.log(`${c.name} | ждали ${c.want.join(', ') || 'нет'} | правила ${show(byRules)}${answers.size ? ` | ИИ ${checked ? show(byAi) : 'нет ответа'}` : ''}`);
});
console.log(`Чатов ${chats.length}. Только правила: ${score.rules} верно.${answers.size
  ? ` С ИИ: ${score.ai} верно, лишняя задача в ${score.falseTasks}, пропущено в ${score.missed}, без ответа ${score.none}.` : ''}`);
