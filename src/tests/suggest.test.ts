// Подсказка вида работ на заглушках: без сети, данные выдуманные.
import { describe, expect, it } from 'vitest';
import { parseChoice } from '../suggest.ts';
import { runSuggest } from '../worker.ts';

const provider = { aiUrl: 'https://ai.example.test/v1', aiKey: 'test-key', model: 'test-model', jsonMode: true };
const workTypes = [{ id: 'id-lift', title: 'Лифт' }, { id: 'id-leak', title: 'Течь' }];
const say = (o: object | string) => new Response(JSON.stringify({ choices: [{ message: { content: typeof o === 'string' ? o : JSON.stringify(o) } }] }), { status: 200 });

async function run(answers: (Response | Error)[], after = 0) {
  const made: [string, string][] = [];
  const asked: string[] = [];
  const core = {
    take: async () => [], answer: async () => true, takeHouse: async () => [], answerHouse: async () => true,
    tasks: async () => ({ items: answers.map((_, i) => ({ taskId: `t${i}`, text: 'капает труба' })), workTypes, next: 7 }),
    suggest: async (t: string, w: string) => (made.push([t, w]), true),
  };
  const f = (async (_: string, init: RequestInit) => {
    asked.push(String(init.body));
    const a = answers[asked.length - 1]!;
    if (a instanceof Error) throw a;
    return a;
  }) as typeof fetch;
  const next = await runSuggest({ core, provider, timeoutMs: 5000, parallel: 2, log: { warn: () => {} }, f }, after);
  return { made, asked, next };
}

describe('подсказка вида работ', () => {
  it('уверен и неисправность одна — подсказка; сомневается, их две или подходящего нет — молчит', async () => {
    const { made, next } = await run([
      say({ problems: 1, workType: 'w2', confidence: 0.9 }), say({ problems: 1, workType: 'w2', confidence: 0.5 }),
      say({ problems: 2, workType: 'w1', confidence: 0.95 }), say({ problems: 1, workType: null, confidence: 0.9 }),
    ]);
    expect(made).toEqual([['t0', 'id-leak']]);
    expect(next).toBe(7);
  });

  it('непонятный ответ на одну заявку остальных не держит', async () => {
    const { made } = await run([say('не JSON'), say({ problems: 1, workType: 'w9', confidence: 1 }), say({ problems: 1, workType: 'w1', confidence: 0.8 })]);
    expect(made).toEqual([['t2', 'id-lift']]);
  });

  it('сервис недоступен — пачка возьмётся снова, номер не сдвинут', async () => {
    await expect(run([new TypeError('fetch failed')])).rejects.toThrow('не ответил');
  });

  it('форма ответа строгая', () => {
    expect(parseChoice('{"problems":"1","workType":"w1","confidence":1}', workTypes)).toBeNull();
    expect(parseChoice('{"problems":1,"workType":"w1","confidence":2}', workTypes)).toBeNull();
    expect(parseChoice('', workTypes)).toBeNull();
  });
});
