// Общий язык с ядром (договор 0.29.0, раздел ai/requests).

export interface Label {
  code: string;
  title: string;
}

export interface AiRequest {
  id: string;
  purpose: 'resident_text';
  /** Уже обезличенный текст: телефоны, адреса, квартиры, имена заменены метками. */
  text: string;
  intents: Label[];
  problems: Label[];
  references: Label[];
  deadlineAt: string;
}

export interface Understanding {
  intent: string;
  problem: string | null;
  hazard: boolean;
  reference: string | null;
  confidence: number;
}

export interface AiAnswer {
  ok: boolean;
  result?: Understanding;
  error?: string;
  model?: string;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
}
