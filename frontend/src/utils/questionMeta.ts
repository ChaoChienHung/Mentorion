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
