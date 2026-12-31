// Вызов ИИ-сервиса и цикл помощника на заглушках: без сети.
import { describe, expect, it } from 'vitest';
import { runBatch } from '../worker.ts';
import type { AiAnswer, AiRequest } from '../types.ts';

const provider = { aiUrl: 'https://ai.example.test/v1', aiKey: 'test-key', model: 'test-model', jsonMode: true };
const req = (id: string, text = 'течёт труба', deadlineMs = 10_000): AiRequest => ({
  id, purpose: 'resident_text', text, deadlineAt: new Date(Date.now() + deadlineMs).toISOString(),
  intents: [{ code: 'problem', title: 'Неисправность' }], problems: [{ code: 'pipe_leak', title: 'Течь' }], references: [],
});
const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const content = (c: string) => ({ choices: [{ message: { content: c } }], usage: { prompt_tokens: 120, completion_tokens: 30 } });
const GOOD = '{"intent":"problem","problem":"pipe_leak","hazard":false,"reference":null,"confidence":0.9}';

async function run(fetchImpl: typeof fetch, items: AiRequest[]) {
  const sent: { id: string; a: AiAnswer }[] = [];
  const calls: RequestInit[] = [];
  const f = (async (url: string, init: RequestInit) => (calls.push(init), fetchImpl(url, init))) as typeof fetch;
  const core = { take: async () => [], answer: async (id: string, a: AiAnswer) => (sent.push({ id, a }), true), takeHouse: async () => [], answerHouse: async () => true, tasks: async () => ({ items: [], workTypes: [], next: 0 }), suggest: async () => true, usage: async () => undefined, balance: async () => undefined };
  await runBatch({ core, provider, timeoutMs: 5000, parallel: 2, log: { warn: () => {} }, f }, items);
  return { sent, calls };
}

describe('помощник', () => {
  it('ответ сервиса → ярлыки ядру, ключ в заголовке, текст жителя — данные в сообщении пользователя', async () => {
    const { sent, calls } = await run(async () => reply(200, content(GOOD)), [req('r1')]);
    expect(sent[0]).toMatchObject({ id: 'r1', a: { ok: true, result: { intent: 'problem', problem: 'pipe_leak' }, inputTokens: 120, model: 'test-model' } });
    const body = JSON.parse(String(calls[0]!.body));
    expect((calls[0]!.headers as Record<string, string>).authorization).toBe('Bearer test-key');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(JSON.parse(body.messages[1].content)).toEqual({ message: 'течёт труба' });
  });

  it('сервис не знает response_format — повтор без него', async () => {
    let n = 0;
    const { sent, calls } = await run(async () => (n++ === 0 ? reply(400, { error: { message: 'response_format is not supported' } }) : reply(200, content(GOOD))), [req('r1')]);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1]!.body)).response_format).toBeUndefined();
    expect(sent[0]!.a.ok).toBe(true);
  });

  it('сбои — короткий код без текста ответа сервиса', async () => {
    const cases: [Response | Error, string][] = [
      [reply(401, 'bad key sk-123'), 'auth'], [reply(429, '{}'), 'rate_limit'], [reply(402, '{}'), 'quota'],
      [reply(503, 'down'), 'server'], [reply(200, content('не JSON')), 'bad_response'], [reply(200, '<html>'), 'bad_response'],
      [new TypeError('fetch failed'), 'network'],
    ];
    for (const [r, code] of cases) {
      const { sent } = await run(async () => { if (r instanceof Error) throw r; return r.clone(); }, [req('x')]);
      expect(sent[0]!.a, code).toMatchObject({ ok: false, error: code });
      expect(JSON.stringify(sent[0]!.a)).not.toMatch(/sk-123|down|html/u);
    }
  });

  it('срок ядра почти истёк — сервис не спрашиваем; все запросы пачки получают ответ', async () => {
    const { sent, calls } = await run(async () => reply(200, content(GOOD)), [req('late', 'x', 200), req('a'), req('b'), req('c')]);
    expect(sent.find((s) => s.id === 'late')!.a).toEqual({ ok: false, error: 'late' });
    expect(calls).toHaveLength(3);
    expect(sent.map((s) => s.id).sort()).toEqual(['a', 'b', 'c', 'late']);
  });
});
