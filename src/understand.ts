// Один запрос ядра → один вызов ИИ-сервиса → ответ для ядра. Сбой — ответ ok:false с коротким кодом.
import { systemPrompt, parseUnderstanding, userMessage } from './prompt.ts';
import { complete, ProviderError, type ProviderSettings } from './provider.ts';
import type { AiAnswer, AiRequest } from './types.ts';

export async function understand(s: ProviderSettings, r: AiRequest, timeoutMs: number, f: typeof fetch = fetch): Promise<AiAnswer> {
  // Не дольше срока ядра: после него ответ уже не нужен.
  const left = new Date(r.deadlineAt).getTime() - Date.now() - 300;
  const limit = Math.min(timeoutMs, left);
  if (limit < 500) return { ok: false, error: 'late' };
  try {
    const c = await complete(s, systemPrompt(r), userMessage(r.text), limit, f);
    const result = parseUnderstanding(c.text, r);
    const usage = { model: s.model.slice(0, 80), latencyMs: c.latencyMs, inputTokens: c.inputTokens, outputTokens: c.outputTokens };
    return result ? { ok: true, result, ...usage } : { ok: false, error: 'bad_response', ...usage };
  } catch (e) {
    return { ok: false, error: e instanceof ProviderError ? e.kind : 'failed' };
  }
}
