import type { QuestionMasteryItem, QuizQuestion } from "../types";

export type QuizOrderMode = "shuffle" | "mastery";
export type QuizDifficultySelectionMode = "mixed" | "per_star";
export type StarBucketKey = 0 | 1 | 2 | 3 | 4 | 5;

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

  // Mastery-First:
  // 1) Due questions (next_review_date <= todayStr) sorted by lowest mastery_score first
  // 2) Unseen / non-due questions sorted by lowest mastery_score first (unseen = 0)
  // 3) Randomize within identical (isDue, mastery_score) buckets
  const buckets = new Map<string, { dueRank: number; score: number; items: QuizQuestion[] }>();
  for (const q of questions) {
    const m = q.id ? masteryMap[q.id] : undefined;
    const isDue = Boolean(m?.next_review_date && m.next_review_date <= todayStr);
    const dueRank = isDue ? 0 : 1;
    const score = m ? m.mastery_score : 0;
    const key = `${dueRank}:${score}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.items.push(q);
    } else {
      buckets.set(key, { dueRank, score, items: [q] });
    }
  }

  const orderedBuckets = Array.from(buckets.values()).sort(
    (a, b) => a.dueRank - b.dueRank || a.score - b.score,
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
}

export function shuffleQuestionOptions(q: QuizQuestion): QuizQuestion {
  if (q.type === "mcq" && Array.isArray(q.options) && q.options.length > 1) {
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
}: SelectQuestionsParams): QuizQuestion[] {
  const byType = questions.filter((q) => enabledTypes.includes(q.type));
  if (byType.length === 0) return [];

  if (selectionMode === "mixed") {
    const pool = byType.filter((q) => enabledStars.includes(normalizeStarBucket(q.difficulty)));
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
    const starPool = byType.filter((q) => normalizeStarBucket(q.difficulty) === star);
    if (starPool.length === 0) continue;
    const ordered = orderQuestionsForMode(starPool, orderMode, masteryMap, todayStr);
    picked.push(...ordered.slice(0, Math.min(quota, ordered.length)));
  }
  const finalOrder = orderMode === "shuffle" ? fisherYatesShuffle(picked) : picked;
  return finalOrder.map(shuffleQuestionOptions);
}
