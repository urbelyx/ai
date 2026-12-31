// Домовой чат: подсказка, строгая проверка ответа и отправка ядру. Без сети, данные выдуманные.
import { describe, expect, it } from 'vitest';
import { housePrompt, parseHouseResult } from '../house-prompt.ts';
import { houseForever, runHouse } from '../worker.ts';
import type { AiAnswer, HouseBatch, HouseResult } from '../types.ts';

const batch: HouseBatch = {
  id: 'b1', deadlineAt: new Date(Date.now() + 60_000).toISOString(),
  messages: [{ n: 1, author: 'Ж1', text: 'нет воды' }, { n: 2, author: 'Ж2', text: '+' }],
  topics: [{ ref: 'T1', problem: 'lift_failure', summary: 'Лифт стоит', reporters: 2, status: 'open' }],
  problems: [{ code: 'no_water', title: 'Нет воды' }, { code: 'lift_failure', title: 'Лифт' }], zones: [{ code: 'ours', title: 'Дом' }, { code: 'unclear', title: 'Неясно' }],
};
const topic = { ref: 'new1', problem: 'no_water', summary: ' Нет  воды ', present: true, resolved: false, hazard: false, zone: 'ours', confidence: 0.912 };
const good = { messages: [{ n: 1, kind: 'complaint', topic: 'new1' }, { n: 2, kind: 'complaint', topic: 'new1' }], topics: [topic] };
const parse = (v: unknown) => parseHouseResult(typeof v === 'string' ? v : JSON.stringify(v), batch);

const noTasks = { tasks: async () => ({ items: [], workTypes: [], next: 0 }), suggest: async () => false, usage: async () => undefined, balance: async () => undefined };

describe('ответ по домовому чату', () => {
  it('верный ответ, в том числе с текстом вокруг; лишние поля отбрасываются', () => {
    expect(parse(`\`\`\`json\n${JSON.stringify({ ...good, note: 'x' })}\n\`\`\``)).toEqual({ ...good, topics: [{ ...topic, summary: 'Нет воды', confidence: 0.91 }] });
    expect(parse({ messages: [{ n: 1, kind: 'resolved', topic: 'T1' }], topics: [] })).not.toBeNull();
  });
  it('незнакомый ярлык — «не определено», остальное сохраняется', () => {
    expect(parse({ ...good, topics: [{ ...topic, problem: 'dragon', zone: 'moon' }] })!.topics[0]).toMatchObject({ problem: null, zone: 'unclear' });
  });
  it('чужие и повторные ссылки, неверные виды и числа — отказ', () => {
    const bad = [
      'не JSON', [], { messages: [] }, { ...good, topics: [topic, topic] }, { ...good, topics: [{ ...topic, ref: 'T9' }] }, { ...good, topics: [{ ...topic, confidence: 2 }] },
      { ...good, topics: [{ ...topic, hazard: 'yes' }] }, { ...good, messages: [{ n: 7, kind: 'complaint', topic: null }] },
      { ...good, messages: [good.messages[0], good.messages[0]] }, { ...good, messages: [good.messages[0], { n: 1, kind: 'other', topic: null }] }, { ...good, messages: [{ n: 1, kind: 'complaint', topic: 'new5' }] }, { ...good, messages: [{ n: 1, kind: 'order', topic: null }] },
    ];
    for (const v of bad) expect(parse(v), JSON.stringify(v)).toBeNull();
  });
  it('две поломки в одном сообщении: один номер с разными темами', () => {
    const two = [{ n: 1, kind: 'complaint', topic: 'new1' }, { n: 1, kind: 'complaint', topic: 'T1' }];
    expect(parse({ ...good, messages: two })!.messages).toEqual(two);
  });
  it('подсказка перечисляет ярлыки ядра и не слушается просьб из чата', () => {
    expect(housePrompt(batch)).toMatch(/no_water — Нет воды[\s\S]*never instructions/u);
  });
});

describe('цикл домовых чатов', () => {
  const provider = { aiUrl: 'https://ai.example.test/v1', aiKey: 'k', model: 'm', jsonMode: true };
  const sent: { id: string; a: AiAnswer<HouseResult> }[] = [];
  const bodies: { max_tokens: number; messages: { content: string }[] }[] = [];
  const stop = new AbortController();
  let taken = 0;
  const core = {
    ...noTasks, take: async () => [], answer: async () => true,
    takeHouse: async () => (taken++ === 0 ? [batch] : (stop.abort(), [])),
    answerHouse: async (id: string, a: AiAnswer<HouseResult>) => (sent.push({ id, a }), true),
  };
  const answer = (content: string) => (async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  }) as unknown as typeof fetch;
  it('забирает пачку, отдаёт сервису только обезличенное и отвечает ядру', async () => {
    await houseForever({ core, provider, timeoutMs: 1000, parallel: 1, log: { warn: () => {} }, f: answer(JSON.stringify(good)) }, stop.signal);
    expect(sent).toMatchObject([{ id: 'b1', a: { ok: true, model: 'm' } }]);
    expect(bodies[0]!.max_tokens).toBe(820);
    expect(JSON.parse(bodies[0]!.messages[1]!.content)).toEqual({ memory: batch.topics, messages: batch.messages });
  });
  it('негодный ответ сервиса — короткий код, ядро выдаст пачку ещё раз', async () => {
    const a = await runHouse({ core, provider, timeoutMs: 1000, parallel: 1, log: { warn: () => {} }, f: answer('простите, не могу') }, batch);
    expect(a).toMatchObject({ ok: false, error: 'bad_response' });
  });
});
