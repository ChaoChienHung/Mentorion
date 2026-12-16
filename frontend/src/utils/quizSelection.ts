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

const EXPECTED_SECONDS_BY_TYPE: Record<string, number> = {
  mcq: 20,
  true_false: 15,
  multi_select: 30,
  fill_in_blank: 30,
  short_answer: 60,
  open: 75,
  short_essay: 120,
  essay: 180,
};

/** Total expected answer seconds across a set of questions based on question type weights. */
export function estimateExpectedSeconds(questions: readonly QuizQuestion[]): number {
  return questions.reduce((sum, q) => sum + (EXPECTED_SECONDS_BY_TYPE[q.type] ?? 30), 0);
}

export interface SuggestedSm2Result {
  rating: number;
  baseRating: number;
  pacePenalty: number;
  accuracyPct: number;
  accuracyDenominator: number;
  countsUnansweredAsWrong: boolean;
  isTightLimit: boolean;
  expectedTotalSeconds: number;
  avgSecondsPerQuestion: number;
  paceRatio: number;
  paceTier: "fast" | "steady" | "slow" | "very_slow" | "overtime";
}

/**
 * Compute recommended 1-5 SM-2 rating from accuracy and question-type-weighted answer pace.
 * For timed quizzes with a reasonable time budget (>= 85% of expected total seconds),
 * unanswered questions count against session accuracy and overtime applies a pace penalty.
 * When a user sets a tight sprint timer (< 85% expected total), grading falls back cleanly
 * to answered questions only so an aggressive time budget never penalizes real mastery.
 */
export function computeSuggestedSm2Rating({
  correctCount,
  answeredQuestions,
  allQuestions,
  elapsedSeconds,
  timeLimitSeconds,
}: {
  correctCount: number;
  answeredQuestions: readonly QuizQuestion[];
  allQuestions?: readonly QuizQuestion[];
  elapsedSeconds: number;
  timeLimitSeconds: number | null;
}): SuggestedSm2Result {
  const totalQuestions = allQuestions && allQuestions.length > 0 ? allQuestions : answeredQuestions;
  const answeredCount = answeredQuestions.length;
  const expectedTotalSeconds = estimateExpectedSeconds(totalQuestions);
  const expectedAnsweredSeconds = estimateExpectedSeconds(answeredQuestions);

  const isTimed = timeLimitSeconds !== null && timeLimitSeconds > 0;
  const isTightLimit =
    isTimed && expectedTotalSeconds > 0 && timeLimitSeconds < expectedTotalSeconds * 0.85;
  const countsUnansweredAsWrong =
    isTimed && !isTightLimit && totalQuestions.length > answeredCount;
  const accuracyDenominator = countsUnansweredAsWrong ? totalQuestions.length : answeredCount;
  const accuracyPct =
    accuracyDenominator > 0 ? Math.round((correctCount / accuracyDenominator) * 100) : 0;

  const baseRating =
    accuracyPct >= 90 ? 5 : accuracyPct >= 75 ? 4 : accuracyPct >= 55 ? 3 : accuracyPct >= 35 ? 2 : 1;

  const avgSecondsPerQuestion = answeredCount > 0 ? Math.round(elapsedSeconds / answeredCount) : 0;
  const paceRatio = expectedAnsweredSeconds > 0 ? elapsedSeconds / expectedAnsweredSeconds : 1;
  const isOvertime = isTimed && !isTightLimit && elapsedSeconds > timeLimitSeconds;

  let paceTier: SuggestedSm2Result["paceTier"] = "steady";
  let pacePenalty = 0;

  if (answeredCount > 0 && elapsedSeconds > 0) {
    if (isOvertime) {
      paceTier = "overtime";
      pacePenalty = baseRating >= 5 ? 2 : baseRating === 4 ? 1 : 0;
    } else if (paceRatio > 2.0) {
      paceTier = "very_slow";
      pacePenalty = baseRating >= 5 ? 2 : baseRating === 4 ? 1 : 0;
    } else if (paceRatio > 1.25) {
      paceTier = "slow";
      pacePenalty = baseRating >= 4 ? 1 : 0;
    } else if (paceRatio <= 0.75) {
      paceTier = "fast";
    }
  }

  const rating = baseRating >= 3 ? Math.max(3, baseRating - pacePenalty) : baseRating;

  return {
    rating,
    baseRating,
    pacePenalty,
    accuracyPct,
    accuracyDenominator,
    countsUnansweredAsWrong,
    isTightLimit,
    expectedTotalSeconds,
    avgSecondsPerQuestion,
    paceRatio,
    paceTier,
  };
}
