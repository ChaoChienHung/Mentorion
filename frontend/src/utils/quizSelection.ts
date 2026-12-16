import type { QuestionMasteryItem, QuizQuestion } from "../types";

export type QuizOrderMode = "shuffle" | "mastery";
export type QuizDifficultySelectionMode = "mixed" | "per_star";
export type StarBucketKey = 0 | 1 | 2 | 3 | 4 | 5;

export const MAX_QUESTION_COOLDOWN_DAYS = 365;

export const MASTERY_COOLDOWN_DAYS: Record<number, number> = {
  0: 0,
  1: 1,
  2: 3,
  3: 10,
  4: 30,
  5: 90,
};

/**
 * Returns the cooldown interval (days) before a mastered question re-enters the default pool:
 * `0 -> 1 -> 3 -> 10 -> 30 -> 90` days for scores `0..5`, then doubles per extra correct
 * answer at score 5 up to `MAX_QUESTION_COOLDOWN_DAYS` (365). Any wrong answer demotes
 * `mastery_score` back to 4 (30 days) or lower immediately.
 */
export function getQuestionCooldownDays(mastery?: QuestionMasteryItem): number {
  if (!mastery || (mastery.mastery_score ?? 0) <= 0) return 0;
  const score = Math.min(5, Math.max(0, Math.round(mastery.mastery_score)));
  if (score < 5) {
    return MASTERY_COOLDOWN_DAYS[score] ?? 0;
  }
  const extra = Math.max(0, (mastery.correct_count ?? 5) - 5);
  return Math.min(MAX_QUESTION_COOLDOWN_DAYS, Math.round(MASTERY_COOLDOWN_DAYS[5] * Math.pow(2, extra)));
}

export function isQuestionEligibleToday(
  q: QuizQuestion,
  masteryMap: Record<string, QuestionMasteryItem>,
  todayStr: string,
): boolean {
  const m = q.id ? masteryMap[q.id] : undefined;
  if (!m || !m.last_practiced_at || (m.mastery_score ?? 0) <= 0) return true;
  const cooldown = getQuestionCooldownDays(m);
  if (cooldown <= 0) return true;
  const lastDateStr = m.last_practiced_at.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDateStr) || !/^\d{4}-\d{2}-\d{2}$/.test(todayStr)) {
    return true;
  }
  const lastMs = Date.parse(`${lastDateStr}T00:00:00Z`);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const elapsedDays = Math.floor((todayMs - lastMs) / (1000 * 60 * 60 * 24));
  return elapsedDays >= cooldown;
}

export function normalizeStarBucket(difficulty: QuizQuestion["difficulty"]): StarBucketKey {
  if (typeof difficulty === "number" && difficulty >= 1 && difficulty <= 5) {
    return Math.round(difficulty) as 1 | 2 | 3 | 4 | 5;
  }
  return 0;
}

export function fisherYatesShuffle<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function orderQuestionsForMode(
  questions: readonly QuizQuestion[],
  mode: QuizOrderMode,
  masteryMap: Record<string, QuestionMasteryItem>,
  todayStr: string,
): QuizQuestion[] {
  if (mode === "shuffle") {
    return fisherYatesShuffle(questions);
  }

  // Single-track Mastery-First (no separate per-question schedule):
  // 1) Not practiced today first (todayRank 0 vs 1)
  // 2) Lowest mastery_score first (unseen = 0)
  // 3) Oldest last_practiced_at date first ("" = never practiced)
  // 4) Fisher-Yates shuffle within identical buckets
  const buckets = new Map<
    string,
    { todayRank: number; score: number; lastDate: string; items: QuizQuestion[] }
  >();
  for (const q of questions) {
    const m = q.id ? masteryMap[q.id] : undefined;
    const lastDate = m?.last_practiced_at ? m.last_practiced_at.slice(0, 10) : "";
    const practicedToday = Boolean(lastDate && lastDate >= todayStr);
    const todayRank = practicedToday ? 1 : 0;
    const score = m ? m.mastery_score : 0;
    const key = `${todayRank}:${score}:${lastDate}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.items.push(q);
    } else {
      buckets.set(key, { todayRank, score, lastDate, items: [q] });
    }
  }

  const orderedBuckets = Array.from(buckets.values()).sort(
    (a, b) =>
      a.todayRank - b.todayRank ||
      a.score - b.score ||
      a.lastDate.localeCompare(b.lastDate),
  );
  return orderedBuckets.flatMap((b) => fisherYatesShuffle(b.items));
}

export interface SelectQuestionsParams {
  questions: readonly QuizQuestion[];
  enabledTypes: readonly string[];
  orderMode: QuizOrderMode;
  selectionMode: QuizDifficultySelectionMode;
  totalCount: number;
  enabledStars: readonly StarBucketKey[];
  starQuotas: Record<StarBucketKey, number>;
  masteryMap: Record<string, QuestionMasteryItem>;
  todayStr: string;
  onlyEligible?: boolean;
}

export function shuffleQuestionOptions(q: QuizQuestion): QuizQuestion {
  if ((q.type === "mcq" || q.type === "multi_select") && Array.isArray(q.options) && q.options.length > 1) {
    return { ...q, options: fisherYatesShuffle(q.options) };
  }
  return q;
}

export function selectQuestionsForSession({
  questions,
  enabledTypes,
  orderMode,
  selectionMode,
  totalCount,
  enabledStars,
  starQuotas,
  masteryMap,
  todayStr,
  onlyEligible = false,
}: SelectQuestionsParams): QuizQuestion[] {
  const byType = questions.filter((q) => enabledTypes.includes(q.type));
  const eligiblePool = onlyEligible
    ? byType.filter((q) => isQuestionEligibleToday(q, masteryMap, todayStr))
    : byType;
  if (eligiblePool.length === 0) return [];

  if (selectionMode === "mixed") {
    const pool = eligiblePool.filter((q) => enabledStars.includes(normalizeStarBucket(q.difficulty)));
    const ordered = orderQuestionsForMode(pool, orderMode, masteryMap, todayStr);
    return ordered
      .slice(0, Math.max(0, Math.min(totalCount, ordered.length)))
      .map(shuffleQuestionOptions);
  }

  const picked: QuizQuestion[] = [];
  const starKeys: StarBucketKey[] = [1, 2, 3, 4, 5, 0];
  for (const star of starKeys) {
    const quota = Math.max(0, starQuotas[star] || 0);
    if (quota <= 0) continue;
    const starPool = eligiblePool.filter((q) => normalizeStarBucket(q.difficulty) === star);
    if (starPool.length === 0) continue;
    const ordered = orderQuestionsForMode(starPool, orderMode, masteryMap, todayStr);
    picked.push(...ordered.slice(0, Math.min(quota, ordered.length)));
  }
  const finalOrder = orderMode === "shuffle" ? fisherYatesShuffle(picked) : picked;
  return finalOrder.map(shuffleQuestionOptions);
}

/** A multi_select answer is correct only when the picked set equals the correct set exactly. */
export function isMultiSelectCorrect(picked: readonly string[], answers: readonly string[] | undefined): boolean {
  const expected = new Set(answers ?? []);
  const got = new Set(picked);
  if (expected.size === 0 || got.size !== expected.size) return false;
  for (const a of expected) if (!got.has(a)) return false;
  return true;
}

/** Splits `|`-delimited accepted answers for a fill_in_blank slot. */
export function splitBlankVariants(expected: string): string[] {
  return expected
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Normalizes LaTeX wrappers, whitespace, and full-width punctuation for fill_in_blank grading. */
export function normalizeBlankAnswer(raw: string): string {
  let s = raw.trim();
  if (!s) return "";

  // Strip paired $...$ inline math delimiters while preserving escaped \$
  s = s.replace(/(?<!\\)\$/g, "");

  // Unwrap common LaTeX text/font wrappers repeatedly
  const wrapperRe = /\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}/g;
  let prev: string;
  do {
    prev = s;
    s = s.replace(wrapperRe, "$1");
  } while (s !== prev);

  // Common LaTeX spacing & symbol escapes
  s = s
    .replace(/\\[,;:! ]/g, " ")
    .replace(/\\%/g, "%")
    .replace(/\\\$/g, "$")
    .replace(/\\times\b/g, "*");

  // Full-width punctuation -> half-width ASCII
  s = s
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/，/g, ",")
    .replace(/：/g, ":")
    .replace(/；/g, ";")
    .replace(/＝/g, "=")
    .replace(/＋/g, "+")
    .replace(/－/g, "-")
    .replace(/／/g, "/");

  // Collapse whitespace, lowercase, and drop spaces around punctuation
  s = s.replace(/\s+/g, " ").trim().toLowerCase();
  s = s.replace(/\s*([,()[\]=+/:])\s*/g, "$1");
  return s;
}

/** Checks whether a user's fill_in_blank input matches any `|`-separated accepted variant. */
export function isFillInBlankCorrect(input: string, expected: string): boolean {
  const normInput = normalizeBlankAnswer(input);
  if (!normInput) return false;
  return splitBlankVariants(expected).some(
    (variant) => normalizeBlankAnswer(variant) === normInput,
  );
}

/** Extracts reference answer and reference points/rubric for free-text grading. */
export function resolveFreeTextReference(q: QuizQuestion): {
  reference_answer: string;
  reference_points: string[];
} {
  const reference_answer =
    q.type === "short_answer" && q.answer !== undefined && q.answer !== null
      ? String(q.answer).trim()
      : "";
  const reference_points =
    q.reference_points && q.reference_points.length > 0
      ? q.reference_points
      : q.rubric && q.rubric.length > 0
        ? q.rubric
        : [];
  return { reference_answer, reference_points };
}
