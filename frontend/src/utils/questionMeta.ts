import type { MentorionLang } from "../i18n";
import type { QuizQuestion } from "../types";

export const QUESTION_TYPE_META: { id: QuizQuestion["type"]; zh: string; en: string }[] = [
  { id: "mcq", zh: "選擇題", en: "MCQ" },
  { id: "multi_select", zh: "多選題", en: "Multi-select" },
  { id: "fill_in_blank", zh: "填空題", en: "Fill in the Blanks" },
  { id: "true_false", zh: "是非題", en: "True / False" },
  { id: "short_answer", zh: "簡答題", en: "Short Answer" },
  { id: "open", zh: "開放題", en: "Open" },
  { id: "short_essay", zh: "短申論", en: "Short Essay" },
  { id: "essay", zh: "申論題", en: "Essay" },
];

export function getQuestionTypeLabel(id: string, lang: MentorionLang): string {
  const meta = QUESTION_TYPE_META.find((t) => t.id === id);
  if (!meta) return id;
  return lang === "zh-Hant" ? meta.zh : meta.en;
}

export function parseDigitCount(raw: string, min: number, max: number, fallback: number): number {
  const asciiDigits = raw
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\D/g, "");
  const parsed = Number.parseInt(asciiDigits, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export type DifficultyStar = 1 | 2 | 3 | 4 | 5;
export const DIFFICULTY_STARS: readonly DifficultyStar[] = [1, 2, 3, 4, 5];

export function toggleDifficultyStar(current: DifficultyStar[], star: DifficultyStar): DifficultyStar[] {
  return current.includes(star)
    ? current.filter((d) => d !== star)
    : [...current, star].sort((a, b) => a - b);
}
