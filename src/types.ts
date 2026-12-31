// Общий язык с ядром (договор 0.33.1, разделы ai/requests и ai/house-batches).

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

export type MessageKind = 'complaint' | 'hazard' | 'resolved' | 'question' | 'notice' | 'advert' | 'past' | 'other';

/** Пачка сообщений домового чата (обезличены, авторы — «Ж1», «Ж2»). */
export interface HouseBatch {
  id: string;
  messages: { n: number; author: string; text: string }[];
  topics: { ref: string; problem: string | null; summary: string; reporters: number; status: string }[];
  problems: Label[];
  zones: Label[];
  deadlineAt: string;
}

export interface HouseResult {
  messages: { n: number; kind: MessageKind; topic: string | null }[];
  topics: {
    ref: string; problem: string | null; summary: string; present: boolean; resolved: boolean; hazard: boolean; zone: string; confidence: number;
  }[];
}

/** Заявка без вида работ, слова обезличены (договор 0.55.0, ai/tasks). */
export interface AiTask {
  taskId: string;
  text: string;
}
export interface WorkTypeChoice {
  id: string;
  title: string;
}
export interface AiTaskList {
  items: AiTask[];
  workTypes: WorkTypeChoice[];
  next: number;
}

/** Расход одного обращения к ИИ-сервису (договор 0.68.0, ai/usage). */
export type Usage = Pick<AiAnswer, 'ok' | 'error' | 'inputTokens' | 'outputTokens'>;

export interface AiAnswer<T = Understanding> {
  ok: boolean;
  result?: T;
  error?: string;
  model?: string;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
}
