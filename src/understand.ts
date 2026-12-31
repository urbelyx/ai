// Один запрос ядра → один вызов ИИ-сервиса → ответ для ядра. Сбой — ответ ok:false с коротким кодом.
import { systemPrompt, parseUnderstanding, userMessage } from './prompt.ts';
import { complete, ProviderError, type ProviderSettings } from './provider.ts';
import { houseMessage, housePrompt, parseHouseResult } from './house-prompt.ts';
import type { AiAnswer, AiRequest, HouseBatch, HouseResult } from './types.ts';

interface Job<T> {
  system: string;
  user: string;
  deadlineAt: string;
  maxTokens: number;
  parse: (text: string) => T | null;
}

export async function ask<T>(s: ProviderSettings, j: Job<T>, timeoutMs: number, f: typeof fetch): Promise<AiAnswer<T>> {
  // Не дольше срока ядра: после него ответ уже не нужен.
  const left = new Date(j.deadlineAt).getTime() - Date.now() - 300;
  const limit = Math.min(timeoutMs, left);
  if (limit < 500) return { ok: false, error: 'late' };
  try {
    const c = await complete(s, j.system, j.user, limit, f, j.maxTokens);
    const result = j.parse(c.text);
    const usage = { model: s.model.slice(0, 80), latencyMs: c.latencyMs, inputTokens: c.inputTokens, outputTokens: c.outputTokens };
    return result ? { ok: true, result, ...usage } : { ok: false, error: 'bad_response', ...usage };
  } catch (e) {
    return { ok: false, error: e instanceof ProviderError ? e.kind : 'failed' };
  }
}

export const understand = (s: ProviderSettings, r: AiRequest, timeoutMs: number, f: typeof fetch = fetch): Promise<AiAnswer> =>
  ask(s, { system: systemPrompt(r), user: userMessage(r.text), deadlineAt: r.deadlineAt, maxTokens: 300, parse: (t) => parseUnderstanding(t, r) }, timeoutMs, f);

/** Ответ растёт с пачкой: по строке на сообщение и до двух десятков тем. */
const houseTokens = (b: HouseBatch) => 700 + b.messages.length * 60;

export const readHouse = (s: ProviderSettings, b: HouseBatch, timeoutMs: number, f: typeof fetch = fetch): Promise<AiAnswer<HouseResult>> =>
  ask(s, { system: housePrompt(b), user: houseMessage(b), deadlineAt: b.deadlineAt, maxTokens: houseTokens(b), parse: (t) => parseHouseResult(t, b) }, timeoutMs, f);
