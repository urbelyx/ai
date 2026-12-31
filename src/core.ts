// Запросы к ядру по договору (раздел ai/requests). Ключ помощника — только из окружения.
import { requestJson, type Fetch } from './http.ts';
import type { AiAnswer, AiRequest, AiTaskList, HouseBatch, HouseResult } from './types.ts';

export interface CoreClient {
  /** stop прерывает ожидание, но не начатую выдачу. */
  take(waitSec: number, limit: number, stop?: AbortSignal): Promise<AiRequest[]>;
  answer(id: string, a: AiAnswer): Promise<boolean>;
  takeHouse(waitSec: number, stop?: AbortSignal): Promise<HouseBatch[]>;
  answerHouse(id: string, a: AiAnswer<HouseResult>): Promise<boolean>;
  tasks(after: number, limit: number): Promise<AiTaskList>;
  /** false — такая подсказка уже была или вид работ уже указал человек. */
  suggest(taskId: string, workTypeId: string): Promise<boolean>;
}

export function coreClient(baseUrl: string, key: string, f: Fetch = fetch): CoreClient {
  const call = (where: string, path: string, init: RequestInit, timeoutMs = 15_000, stop?: AbortSignal) =>
    requestJson(f, where, `${baseUrl}${path}`, {
      ...init, headers: { authorization: `Bearer ${key}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    }, timeoutMs, stop);
  return {
    async take(waitSec, limit, stop) {
      const body = (await call('ядро: очередь', `/ai/requests?wait=${waitSec}&limit=${limit}`, { method: 'GET' }, (waitSec + 15) * 1000, stop)) as { items: AiRequest[] };
      return body.items;
    },
    async answer(id, a) {
      const body = (await call('ядро: ответ', `/ai/requests/${encodeURIComponent(id)}/answer`, { method: 'POST', body: JSON.stringify(a) })) as { accepted: boolean };
      return body.accepted;
    },
    async takeHouse(waitSec, stop) {
      const body = (await call('ядро: домовые чаты', `/ai/house-batches?wait=${waitSec}&limit=1`, { method: 'GET' }, (waitSec + 15) * 1000, stop)) as { items: HouseBatch[] };
      return body.items;
    },
    async answerHouse(id, a) {
      const body = (await call('ядро: ответ', `/ai/house-batches/${encodeURIComponent(id)}/answer`, { method: 'POST', body: JSON.stringify(a) })) as { accepted: boolean };
      return body.accepted;
    },
    tasks: async (after, limit) => (await call('ядро: заявки', `/ai/tasks?after=${after}&limit=${limit}`, { method: 'GET' })) as AiTaskList,
    async suggest(taskId, workTypeId) {
      const body = { taskId, workTypeId, kind: 'work_type', reason: 'По словам заявки' };
      return ((await call('ядро: подсказка', '/ai/suggestions', { method: 'POST', body: JSON.stringify(body) })) as { created: boolean }).created;
    },
  };
}
