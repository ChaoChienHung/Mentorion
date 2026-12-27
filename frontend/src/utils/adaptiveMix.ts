import type { QuizQuestion } from "../types";

/** Shapes of `/api/quiz/adaptive-mix` (backend `schemas/quiz_mix.py`). Counts are always computed by the backend. */
export interface QuizMixLevel {
  level: number;
  weights: Partial<Record<QuizQuestion["type"], number>>;
}

export interface QuizMixSettings {
  enabled: boolean;
  levels: QuizMixLevel[];
  default_levels: QuizMixLevel[];
}

export interface QuizMixPreview {
  enabled: boolean;
  mastery_level: number;
  items: { type: QuizQuestion["type"]; count: number }[];
}
