// Остановка помощника: ожидание прерывается сразу, взятый у ядра запрос получает ответ. Ядро и ИИ-сервис — заглушки на этой машине.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url));
const ANSWER = { choices: [{ message: { content: '{"intent":"problem","problem":"pipe_leak","hazard":false,"reference":null,"confidence":0.9}' } }] };
const REQUEST = {
  id: 'r1', purpose: 'resident_text', text: 'течёт труба', deadlineAt: new Date(Date.now() + 60_000).toISOString(),
  intents: [{ code: 'problem', title: 'Неисправность' }], problems: [{ code: 'pipe_leak', title: 'Течь' }], references: [],
};
const ends: (() => void)[] = [];
afterEach(() => { for (const end of ends.splice(0)) end(); });

/** Помощник отдельным процессом; ядро отдаёт items один раз, дальше держит запросы, ИИ-сервис думает секунду. */
async function helper(items: object[]) {
  const asked: string[] = [];
  const json = (res: ServerResponse, body: object) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const path = req.url!.split('?')[0]!;
    asked.push(path);
    if (path === '/ai/tasks') json(res, { items: [], workTypes: [], next: 0 });
    else if (path === '/v1/chat/completions') setTimeout(() => json(res, ANSWER), 1000);
    else if (path.endsWith('/answer')) json(res, { accepted: true });
    else if (path === '/ai/requests' && items.length) json(res, { items: items.splice(0) });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const p = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', MAIN], {
    env: { PATH: process.env.PATH, CORE_URL: base, CORE_KEY: 'k', AI_URL: `${base}/v1`, AI_KEY: 'k', AI_MODEL: 'm', AI_SUGGEST: '1' },
  });
  ends.push(() => { p.kill('SIGKILL'); server.closeAllConnections(); server.close(); });
  const until = async (path: string) => { while (!asked.includes(path)) await sleep(20); };
  const stop = async () => {
    const from = Date.now();
    p.kill('SIGTERM');
    const [code] = await once(p, 'exit');
    return { code, ms: Date.now() - from };
  };
  return { asked, until, stop };
}

it('запросов нет: помощник останавливается сразу, а не ждёт конца опроса', async () => {
  const h = await helper([]);
  await h.until('/ai/tasks');
  await h.until('/ai/house-batches');
  const { code, ms } = await h.stop();
  expect(code).toBe(0);
  expect(ms).toBeLessThan(900);
}, 15_000);

it('ИИ-сервис ещё думает: помощник дожидается его и отвечает ядру, нового не берёт', async () => {
  const h = await helper([REQUEST]);
  await h.until('/v1/chat/completions');
  const { code } = await h.stop();
  expect(code).toBe(0);
  expect(h.asked).toContain('/ai/requests/r1/answer');
  expect(h.asked.filter((x) => x === '/ai/requests')).toHaveLength(1);
}, 15_000);
