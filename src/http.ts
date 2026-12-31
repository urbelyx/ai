// Запрос с тайм-аутом. Текст ответа в ошибку не попадает (там могут быть данные жителя).
export class HttpFailure extends Error {
  readonly status: number;
  constructor(status: number, where: string) {
    super(`${where}: ответ ${status}`);
    this.status = status;
  }
  /** Временная ошибка: стоит повторить позже. */
  get temporary(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export type Fetch = typeof fetch;

/**
 * stop прерывает только ожидание ответа: начавшийся ответ дочитываем, в нём уже выданные нам запросы.
 * Не AbortSignal.any: с сигналом, который живёт столько же, сколько помощник, Node держит в памяти каждый запрос.
 */
export async function requestJson(f: Fetch, where: string, url: string, init: RequestInit, timeoutMs: number, stop?: AbortSignal): Promise<unknown> {
  const cut = new AbortController();
  const abort = () => cut.abort();
  const late = setTimeout(abort, timeoutMs);
  stop?.addEventListener('abort', abort);
  try {
    const res = await f(url, { ...init, signal: cut.signal }).catch(() => { throw new HttpFailure(0, where); });
    stop?.removeEventListener('abort', abort);
    if (!res.ok) throw new HttpFailure(res.status, where);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } finally {
    stop?.removeEventListener('abort', abort);
    clearTimeout(late);
  }
}
