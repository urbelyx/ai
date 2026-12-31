// Настройки только из окружения. В репозитории — ни ключей, ни адресов серверов.

export interface Config {
  coreUrl: string;
  coreKey: string;
  /** Адрес ИИ-сервиса, совместимого с OpenAI (…/v1), ключ и модель. */
  aiUrl: string;
  aiKey: string;
  model: string;
  /** Сколько ждать ИИ-сервис на один запрос (не дольше срока ядра). */
  timeoutMs: number;
  /** То же для пачки домового чата. */
  houseTimeoutMs: number;
  /** Сколько запросов к ИИ-сервису одновременно. */
  parallel: number;
  /** Отправлять response_format json_object (не все сервисы его понимают). */
  jsonMode: boolean;
  /** Подсказки вида работ (AI_SUGGEST=1). По умолчанию выключены: сначала измеряем точность, и одной галочки организации мало. */
  suggest: boolean;
}

function need(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name]?.trim();
  if (!v) throw new Error(`Не задано ${name}`);
  return v;
}

function int(env: NodeJS.ProcessEnv, name: string, def: number, min: number, max: number): number {
  const v = Number(env[name] ?? def);
  if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${name}: целое от ${min} до ${max}`);
  return v;
}

export function readAiConfig(env: NodeJS.ProcessEnv = process.env): Pick<Config, 'aiUrl' | 'aiKey' | 'model' | 'timeoutMs' | 'houseTimeoutMs' | 'jsonMode'> {
  const aiUrl = need(env, 'AI_URL').replace(/\/$/, '');
  if (!/^https:\/\//.test(aiUrl) && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(`${aiUrl}/`)) throw new Error('AI_URL: только https');
  return {
    aiUrl, aiKey: need(env, 'AI_KEY'), model: need(env, 'AI_MODEL'),
    timeoutMs: int(env, 'AI_TIMEOUT_MS', 19_000, 1000, 60_000), houseTimeoutMs: int(env, 'AI_HOUSE_TIMEOUT_MS', 90_000, 1000, 115_000),
    jsonMode: (env.AI_JSON_MODE ?? '1') !== '0',
  };
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    coreUrl: need(env, 'CORE_URL').replace(/\/$/, ''), coreKey: need(env, 'CORE_KEY'),
    ...readAiConfig(env), parallel: int(env, 'AI_PARALLEL', 4, 1, 16), suggest: env.AI_SUGGEST?.trim() === '1',
  };
}
