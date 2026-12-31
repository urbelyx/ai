// Вызов ИИ-сервиса в виде, совместимом с OpenAI: POST {AI_URL}/chat/completions, ключ Bearer.
// Текст ответа сервиса в ошибку не копируется (сервис может повторить запрос) — только короткий код.
import { requestJson } from './http.ts';

export type ProviderErrorKind = 'auth' | 'quota' | 'rate_limit' | 'timeout' | 'network' | 'server' | 'bad_response' | 'bad_request';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  constructor(kind: ProviderErrorKind) {
    super(`ИИ-сервис: ${kind}`);
    this.kind = kind;
  }
}

export interface Completion {
  text: string;
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  latencyMs: number;
}

export interface ProviderSettings {
  aiUrl: string;
  aiKey: string;
  model: string;
  jsonMode: boolean;
}

const MAX_BODY = 256 * 1024;

function kindOf(status: number, raw: string): ProviderErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402 || /quota|billing|insufficient|balance|credit/iu.test(raw.slice(0, 2000))) return 'quota';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  return 'bad_request';
}

/** Остаток токенов на счёте: GET {AI_URL}/balance, поле token_balance (так у AI STAR). Сервис не отдаёт или ответил непонятно — undefined. */
export async function balance(s: ProviderSettings, timeoutMs: number, f: typeof fetch = fetch, stop?: AbortSignal): Promise<number | undefined> {
  const init: RequestInit = { redirect: 'error', headers: { accept: 'application/json', authorization: `Bearer ${s.aiKey}` } };
  const body = (await requestJson(f, 'ИИ-сервис: остаток', `${s.aiUrl}/balance`, init, timeoutMs, stop).catch(() => null)) as { token_balance?: number } | null;
  const n = Math.floor(body?.token_balance ?? NaN);
  return Number.isSafeInteger(n) ? Math.max(0, n) : undefined;
}

async function post(s: ProviderSettings, body: object, timeoutMs: number, f: typeof fetch): Promise<{ status: number; raw: string }> {
  try {
    const res = await f(`${s.aiUrl}/chat/completions`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${s.aiKey}` },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    if (raw.length > MAX_BODY) throw new ProviderError('bad_response');
    return { status: res.status, raw };
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'network');
  }
}

export async function complete(s: ProviderSettings, system: string, user: string, timeoutMs: number, f: typeof fetch = fetch, maxTokens = 300): Promise<Completion> {
  const started = Date.now();
  const base = { model: s.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens, stream: false };
  let r = await post(s, s.jsonMode ? { ...base, response_format: { type: 'json_object' } } : base, timeoutMs, f);
  // Сервис не понимает response_format — повторить без него (время то же).
  if (r.status === 400 && s.jsonMode && /response_format/iu.test(r.raw.slice(0, 2000))) r = await post(s, base, Math.max(1000, timeoutMs - (Date.now() - started)), f);
  if (r.status < 200 || r.status >= 300) throw new ProviderError(kindOf(r.status, r.raw));
  let parsed: { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  try {
    parsed = JSON.parse(r.raw);
  } catch {
    throw new ProviderError('bad_response');
  }
  const text = parsed.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new ProviderError('bad_response');
  const n = (v: unknown) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
  return { text, inputTokens: n(parsed.usage?.prompt_tokens), outputTokens: n(parsed.usage?.completion_tokens), latencyMs: Date.now() - started };
}
