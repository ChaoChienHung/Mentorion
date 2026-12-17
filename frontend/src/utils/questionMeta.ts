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

/** Question mastery runs 0..MAX_MASTERY_SCORE (backend `domain/question_schedule.py`); 6 = 已熟練. */
export const MAX_MASTERY_SCORE = 6;

export type MasteryBucket = "unseen" | "weak" | "fair" | "mastered" | "learned";

export const MASTERY_BUCKET_ORDER: readonly MasteryBucket[] = [
  "unseen",
  "weak",
  "fair",
  "mastered",
  "learned",
];

export function getMasteryBucket(score: number | undefined): MasteryBucket {
  if (score === undefined || score <= 0) return "unseen";
  if (score <= 2) return "weak";
  if (score === 3) return "fair";
  if (score < MAX_MASTERY_SCORE) return "mastered";
  return "learned";
}

export function getMasteryBucketLabel(bucket: MasteryBucket, lang: MentorionLang): string {
  const zh = lang === "zh-Hant";
  switch (bucket) {
    case "unseen":
      return zh ? "未練過" : "Unseen";
    case "weak":
      return zh ? "不熟 (1–2)" : "Weak (1–2)";
    case "fair":
      return zh ? "模糊 (3)" : "Fair (3)";
    case "mastered":
      return zh ? "精熟 (4–5)" : "Mastered (4–5)";
    case "learned":
      return zh ? "已熟練 (6)" : "Learned (6)";
  }
}

export function getMasteryDotMeta(score: number | undefined, lang: MentorionLang) {
  const zh = lang === "zh-Hant";
  if (score === undefined || score <= 0) {
    return {
      dotClass: "bg-zinc-300",
      textClass: "text-zinc-500",
      label: zh ? "未練過" : "Unseen",
    };
  }
  if (score <= 2) {
    return {
      dotClass: "bg-rose-500",
      textClass: "text-rose-700",
      label: zh ? `不熟 ${score}/${MAX_MASTERY_SCORE}` : `Weak ${score}/${MAX_MASTERY_SCORE}`,
    };
  }
  if (score === 3) {
    return {
      dotClass: "bg-amber-400",
      textClass: "text-amber-700",
      label: zh ? `模糊 3/${MAX_MASTERY_SCORE}` : `Fair 3/${MAX_MASTERY_SCORE}`,
    };
  }
  if (score < MAX_MASTERY_SCORE) {
    return {
      dotClass: "bg-emerald-500",
      textClass: "text-emerald-700",
      label: zh ? `精熟 ${score}/${MAX_MASTERY_SCORE}` : `Mastered ${score}/${MAX_MASTERY_SCORE}`,
    };
  }
  return {
    dotClass: "bg-emerald-700",
    textClass: "text-emerald-800",
    label: zh ? "已熟練" : "Learned",
  };
}
