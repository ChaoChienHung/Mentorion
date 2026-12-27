import type { MentorionLang } from "../i18n";
import type { QuizQuestion } from "../types";
import { getQuestionTypeLabel } from "./questionMeta";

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

/** "選擇題 1、簡答題 2" */
export function formatMix(items: QuizMixPreview["items"], lang: MentorionLang): string {
  return items.map((i) => `${getQuestionTypeLabel(i.type, lang)} ${i.count}`).join(lang === "zh-Hant" ? "、" : ", ");
}
