import type { QuestionMasteryItem, QuizQuestion } from "../types";

export type QuizOrderMode = "shuffle" | "mastery";
export type QuizDifficultySelectionMode = "mixed" | "per_star";
export type StarBucketKey = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * True unless the question is not due yet. The backend owns the FSRS schedule
 * (`backend/app/domain/question_schedule.py`) and stores `next_review_date`; the frontend only
 * compares that date with today.
 */
export function isQuestionEligibleToday(
  q: QuizQuestion,
  masteryMap: Record<string, QuestionMasteryItem>,
  todayStr: string,
): boolean {
  const mastery = q.id ? masteryMap[q.id] : undefined;
  if (mastery?.pending_sync) return false;
  const due = mastery?.next_review_date;
  return !due || due <= todayStr;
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

  // Mastery-First ordering (the cooldown filter is applied separately):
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
  /** 適性配題：各題型要抽幾題（後端算好），只用在 mixed 模式。 */
  typeCounts?: Partial<Record<QuizQuestion["type"], number>>;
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
  typeCounts,
}: SelectQuestionsParams): QuizQuestion[] {
  const byType = questions.filter((q) => enabledTypes.includes(q.type));
  const eligiblePool = onlyEligible
    ? byType.filter((q) => isQuestionEligibleToday(q, masteryMap, todayStr))
    : byType;
  if (eligiblePool.length === 0) return [];

  if (selectionMode === "mixed") {
    const pool = eligiblePool.filter((q) => enabledStars.includes(normalizeStarBucket(q.difficulty)));
    const ordered = orderQuestionsForMode(pool, orderMode, masteryMap, todayStr);
    if (typeCounts) {
      const left = { ...typeCounts };
      return ordered
        .filter((q) => {
          const n = left[q.type] ?? 0;
          if (n > 0) left[q.type] = n - 1;
          return n > 0;
        })
        .map(shuffleQuestionOptions);
    }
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

export const DEFAULT_EXPECTED_SECONDS_BY_TYPE: Readonly<Record<QuizQuestion["type"], number>> = {
  mcq: 20,
  true_false: 15,
  multi_select: 30,
  fill_in_blank: 30,
  short_answer: 60,
  open: 75,
  short_essay: 120,
  essay: 180,
};

export const PACE_TARGETS_STORAGE_KEY = "mentorion-pace-targets";
export const PACE_TARGETS_CHANGED_EVENT = "mentorion-pace-targets-changed";

function clampPaceSeconds(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(5, Math.min(1800, Math.round(num)));
}

function normalizePaceTargetsMap(
  raw?: Partial<Record<string, unknown>> | null,
): Record<QuizQuestion["type"], number> {
  const result: Record<QuizQuestion["type"], number> = {
    ...DEFAULT_EXPECTED_SECONDS_BY_TYPE,
  };
  if (!raw) return result;
  for (const key of Object.keys(DEFAULT_EXPECTED_SECONDS_BY_TYPE) as QuizQuestion["type"][]) {
    if (key in raw) {
      result[key] = clampPaceSeconds(raw[key], DEFAULT_EXPECTED_SECONDS_BY_TYPE[key]);
    }
  }
  return result;
}

/** Load user-configured per-question-type pace targets from localStorage, falling back to defaults. */
export function loadPaceTargets(): Record<QuizQuestion["type"], number> {
  if (typeof window === "undefined") {
    return { ...DEFAULT_EXPECTED_SECONDS_BY_TYPE };
  }
  try {
    const raw = window.localStorage.getItem(PACE_TARGETS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_EXPECTED_SECONDS_BY_TYPE };
    return normalizePaceTargetsMap(JSON.parse(raw) as Partial<Record<string, unknown>>);
  } catch {
    return { ...DEFAULT_EXPECTED_SECONDS_BY_TYPE };
  }
}

/** Persist custom per-question-type pace targets to localStorage and notify active quiz views. */
export function savePaceTargets(
  overrides: Partial<Record<QuizQuestion["type"], number>>,
): Record<QuizQuestion["type"], number> {
  const normalized = normalizePaceTargetsMap(overrides);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PACE_TARGETS_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(new Event(PACE_TARGETS_CHANGED_EVENT));
    } catch {
      // Ignore storage quota / privacy mode errors cleanly.
    }
  }
  return normalized;
}

/** Clear custom pace targets and restore defaults. */
export function resetPaceTargets(): Record<QuizQuestion["type"], number> {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PACE_TARGETS_STORAGE_KEY);
      window.dispatchEvent(new Event(PACE_TARGETS_CHANGED_EVENT));
    } catch {
      // Ignore storage errors cleanly.
    }
  }
  return { ...DEFAULT_EXPECTED_SECONDS_BY_TYPE };
}

/** Total expected answer seconds across a set of questions based on question type targets. */
export function estimateExpectedSeconds(
  questions: readonly QuizQuestion[],
  paceTargets?: Partial<Record<string, number>>,
): number {
  const targets = paceTargets ?? loadPaceTargets();
  return questions.reduce(
    (sum, q) =>
      sum +
      (targets[q.type] ??
        DEFAULT_EXPECTED_SECONDS_BY_TYPE[q.type as QuizQuestion["type"]] ??
        30),
    0,
  );
}

/** Estimated seconds spent on answers so far. Deleted questions count as an average one. */
export function estimateAnswerSeconds(countByType: Readonly<Record<string, number>>, paceTargets = loadPaceTargets()): number {
  const known = Object.entries(countByType).filter(([type]) => type in paceTargets);
  const answers = known.reduce((sum, [, count]) => sum + count, 0);
  const seconds = known.reduce((sum, [type, count]) => sum + count * paceTargets[type as QuizQuestion["type"]], 0);
  const total = Object.values(countByType).reduce((sum, count) => sum + count, 0);
  return Math.round(seconds + (total - answers) * (answers ? seconds / answers : DEFAULT_EXPECTED_SECONDS_BY_TYPE.mcq));
}

export interface SuggestedRatingResult {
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
 * Compute the recommended four-level review grade (1 忘了 · 2 困難 · 3 記得 · 4 簡單) from accuracy
 * and question-type-weighted answer pace. The backend turns the chosen grade into the schedule.
 * For timed quizzes with a reasonable time budget (>= 85% of expected total seconds),
 * unanswered questions count against session accuracy and overtime applies a pace penalty.
 * When a user sets a tight sprint timer (< 85% expected total), grading falls back cleanly
 * to answered questions only so an aggressive time budget never penalizes real mastery.
 */
export function computeSuggestedRating({
  correctCount,
  answeredQuestions,
  allQuestions,
  elapsedSeconds,
  timeLimitSeconds,
  paceTargets,
}: {
  correctCount: number;
  answeredQuestions: readonly QuizQuestion[];
  allQuestions?: readonly QuizQuestion[];
  elapsedSeconds: number;
  timeLimitSeconds: number | null;
  paceTargets?: Partial<Record<string, number>>;
}): SuggestedRatingResult {
  const totalQuestions = allQuestions && allQuestions.length > 0 ? allQuestions : answeredQuestions;
  const answeredCount = answeredQuestions.length;
  const targets = paceTargets ?? loadPaceTargets();
  const expectedTotalSeconds = estimateExpectedSeconds(totalQuestions, targets);
  const expectedAnsweredSeconds = estimateExpectedSeconds(answeredQuestions, targets);

  const isTimed = timeLimitSeconds !== null && timeLimitSeconds > 0;
  const isTightLimit =
    isTimed && expectedTotalSeconds > 0 && timeLimitSeconds < expectedTotalSeconds * 0.85;
  const countsUnansweredAsWrong =
    isTimed && !isTightLimit && totalQuestions.length > answeredCount;
  const accuracyDenominator = countsUnansweredAsWrong ? totalQuestions.length : answeredCount;
  const accuracyPct =
    accuracyDenominator > 0 ? Math.round((correctCount / accuracyDenominator) * 100) : 0;

  const baseRating = accuracyPct >= 90 ? 4 : accuracyPct >= 70 ? 3 : accuracyPct >= 40 ? 2 : 1;

  const avgSecondsPerQuestion = answeredCount > 0 ? Math.round(elapsedSeconds / answeredCount) : 0;
  const paceRatio = expectedAnsweredSeconds > 0 ? elapsedSeconds / expectedAnsweredSeconds : 1;
  const isOvertime = isTimed && !isTightLimit && elapsedSeconds > timeLimitSeconds;

  let paceTier: SuggestedRatingResult["paceTier"] = "steady";
  let pacePenalty = 0;

  if (answeredCount > 0 && elapsedSeconds > 0) {
    if (isOvertime) {
      paceTier = "overtime";
      pacePenalty = baseRating >= 3 ? 1 : 0;
    } else if (paceRatio > 2.0) {
      paceTier = "very_slow";
      pacePenalty = baseRating >= 3 ? 1 : 0;
    } else if (paceRatio > 1.25) {
      paceTier = "slow";
      pacePenalty = baseRating === 4 ? 1 : 0;
    } else if (paceRatio <= 0.75) {
      paceTier = "fast";
    }
  }

  // Slow recall costs at most one grade and never turns a passing session into 忘了.
  const rating = baseRating >= 2 ? Math.max(2, baseRating - pacePenalty) : baseRating;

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
