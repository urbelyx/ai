// Запросы к ядру по договору (раздел ai/requests). Ключ помощника — только из окружения.
import { requestJson, type Fetch } from './http.ts';
import type { AiAnswer, AiRequest } from './types.ts';

export interface CoreClient {
  take(waitSec: number, limit: number): Promise<AiRequest[]>;
  answer(id: string, a: AiAnswer): Promise<boolean>;
}

export function coreClient(baseUrl: string, key: string, f: Fetch = fetch): CoreClient {
  const call = (where: string, path: string, init: RequestInit, timeoutMs = 15_000) =>
    requestJson(f, where, `${baseUrl}${path}`, {
      ...init, headers: { authorization: `Bearer ${key}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    }, timeoutMs);
  return {
    async take(waitSec, limit) {
      const body = (await call('ядро: очередь', `/ai/requests?wait=${waitSec}&limit=${limit}`, { method: 'GET' }, (waitSec + 15) * 1000)) as { items: AiRequest[] };
      return body.items;
    },
    async answer(id, a) {
      const body = (await call('ядро: ответ', `/ai/requests/${encodeURIComponent(id)}/answer`, { method: 'POST', body: JSON.stringify(a) })) as { accepted: boolean };
      return body.accepted;
    },
  };
}
