import { useEffect, useMemo, useState } from "react";
import { Minus, Plus, Shuffle, Sparkles, Target } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { QuestionMasteryItem, QuizQuestion } from "../types";
import { toLocalDateStr } from "../utils/date";
import {
  normalizeStarBucket,
  selectQuestionsForSession,
  type QuizDifficultySelectionMode,
  type QuizOrderMode,
  type StarBucketKey,
} from "../utils/quizSelection";

const TYPE_ORDER: QuizQuestion["type"][] = [
  "mcq",
  "true_false",
  "fill_in_blank",
  "short_answer",
  "open",
  "short_essay",
  "essay",
];

const TYPE_LABELS: Record<string, { zh: string; en: string }> = {
  mcq: { zh: "選擇題", en: "MCQ" },
  true_false: { zh: "是非題", en: "True / False" },
  fill_in_blank: { zh: "填空題", en: "Fill in Blanks" },
  short_answer: { zh: "簡答題", en: "Short Answer" },
  open: { zh: "開放題", en: "Open" },
  short_essay: { zh: "短申論", en: "Short Essay" },
  essay: { zh: "申論題", en: "Essay" },
};

const QUICK_COUNTS = [10, 20, 30, 40] as const;
const STAR_KEYS: StarBucketKey[] = [1, 2, 3, 4, 5, 0];

interface QuizSetupPanelProps {
  questions: QuizQuestion[];
  masteryMap: Record<string, QuestionMasteryItem>;
  lang: MentorionLang;
  onStart: (selectedQuestions: QuizQuestion[]) => void;
  onCancel?: () => void;
  startLabel?: string;
}

export function QuizSetupPanel({
  questions,
  masteryMap,
  lang,
  onStart,
  onCancel,
  startLabel,
}: QuizSetupPanelProps) {
  const zh = lang === "zh-Hant";
  const todayStr = toLocalDateStr();

  const availableTypes = useMemo(() => {
    const present = new Set(questions.map((q) => q.type));
    return TYPE_ORDER.filter((t) => present.has(t));
  }, [questions]);

  const [enabledTypes, setEnabledTypes] = useState<QuizQuestion["type"][]>(() => {
    const defaults = availableTypes.filter((t) =>
      ["mcq", "true_false", "fill_in_blank"].includes(t),
    );
    return defaults.length > 0 ? defaults : availableTypes;
  });

  // Re-sync enabledTypes when a different question bank loads
  useEffect(() => {
    setEnabledTypes((curr) => {
      const stillValid = curr.filter((t) => availableTypes.includes(t));
      if (stillValid.length > 0) return stillValid;
      const defaults = availableTypes.filter((t) =>
        ["mcq", "true_false", "fill_in_blank"].includes(t),
      );
      return defaults.length > 0 ? defaults : availableTypes;
    });
  }, [availableTypes]);

  const [orderMode, setOrderMode] = useState<QuizOrderMode>("shuffle");
  const [selectionMode, setSelectionMode] = useState<QuizDifficultySelectionMode>("mixed");

  const typeFiltered = useMemo(
    () => questions.filter((q) => enabledTypes.includes(q.type)),
    [questions, enabledTypes],
  );

  const starCounts = useMemo(() => {
    const counts: Record<StarBucketKey, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const q of typeFiltered) {
      counts[normalizeStarBucket(q.difficulty)] += 1;
    }
    return counts;
  }, [typeFiltered]);

  const presentStarKeys = useMemo(
    () => STAR_KEYS.filter((k) => starCounts[k] > 0),
    [starCounts],
  );

  const [enabledStars, setEnabledStars] = useState<StarBucketKey[]>([1, 2, 3, 4, 5, 0]);
  const [totalCount, setTotalCount] = useState<number>(10);
  const [starQuotas, setStarQuotas] = useState<Record<StarBucketKey, number>>({
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  });

  // Clamp starQuotas whenever starCounts change
  useEffect(() => {
    setStarQuotas((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const k of STAR_KEYS) {
        const clamped = Math.min(prev[k] || 0, starCounts[k]);
        if (clamped !== prev[k]) {
          next[k] = clamped;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [starCounts]);

  const mixedPoolCount = useMemo(
    () =>
      typeFiltered.filter((q) => enabledStars.includes(normalizeStarBucket(q.difficulty))).length,
    [typeFiltered, enabledStars],
  );

  const clampedMixedCount = useMemo(() => {
    if (mixedPoolCount <= 0) return 0;
    return Math.max(1, Math.min(totalCount, mixedPoolCount));
  }, [totalCount, mixedPoolCount]);

  const perStarTotal = useMemo(
    () =>
      STAR_KEYS.reduce((sum, k) => sum + Math.min(starQuotas[k] || 0, starCounts[k]), 0),
    [starQuotas, starCounts],
  );

  const effectiveCount = selectionMode === "mixed" ? clampedMixedCount : perStarTotal;

  const dueCount = useMemo(
    () =>
      typeFiltered.filter((q) => {
        const m = q.id ? masteryMap[q.id] : undefined;
        return Boolean(m?.next_review_date && m.next_review_date <= todayStr);
      }).length,
    [typeFiltered, masteryMap, todayStr],
  );

  const toggleType = (typeId: QuizQuestion["type"]) => {
    setEnabledTypes((prev) =>
      prev.includes(typeId) ? prev.filter((t) => t !== typeId) : [...prev, typeId],
    );
  };

  const toggleStar = (star: StarBucketKey) => {
    setEnabledStars((prev) =>
      prev.includes(star) ? prev.filter((s) => s !== star) : [...prev, star],
    );
  };

  const handleStart = () => {
    if (effectiveCount <= 0) return;
    const picked = selectQuestionsForSession({
      questions,
      enabledTypes,
      orderMode,
      selectionMode,
      totalCount: clampedMixedCount,
      enabledStars,
      starQuotas,
      masteryMap,
      todayStr,
    });
    if (picked.length > 0) onStart(picked);
  };

  const renderStarLabel = (star: StarBucketKey) => {
    if (star === 0) return zh ? "未分級" : "Unrated";
    return (
      <span className="font-mono tracking-tight">
        {"★".repeat(star)}
        <span className="opacity-30">{"★".repeat(5 - star)}</span>
      </span>
    );
  };

  return (
    <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-5 space-y-5 text-left">
      {/* 1. Question Types */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {zh ? "1. 選擇題型" : "1. Question Types"}
          </span>
          <span className="text-xs font-mono text-zinc-400">
            {zh ? `可用共 ${typeFiltered.length} 題` : `${typeFiltered.length} matching`}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {availableTypes.map((typeId) => {
            const active = enabledTypes.includes(typeId);
            const countForType = questions.filter((q) => q.type === typeId).length;
            const label = TYPE_LABELS[typeId]?.[zh ? "zh" : "en"] || typeId;
            return (
              <button
                key={typeId}
                type="button"
                onClick={() => toggleType(typeId)}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? "bg-zinc-950 text-white border-zinc-950"
                    : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-500"
                }`}
              >
                {label} <span className="font-mono opacity-75">({countForType})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Ordering Mode: Shuffle vs Mastery-First */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {zh ? "2. 出題模式" : "2. Ordering Mode"}
          </span>
          {orderMode === "mastery" && (
            <span className="text-[11px] font-mono text-zinc-500">
              {zh ? `單題到期 ${dueCount} 題` : `${dueCount} due`}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setOrderMode("shuffle")}
            className={`flex items-center justify-between px-4 py-2.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              orderMode === "shuffle"
                ? "bg-zinc-950 text-white border-zinc-950"
                : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Shuffle size={13} />
              <span>{zh ? "隨機洗牌（Shuffle）" : "Random Shuffle"}</span>
            </span>
            <span className="text-[11px] opacity-70">{zh ? "混合抽題" : "Uniform"}</span>
          </button>
          <button
            type="button"
            onClick={() => setOrderMode("mastery")}
            className={`flex items-center justify-between px-4 py-2.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              orderMode === "mastery"
                ? "bg-zinc-950 text-white border-zinc-950"
                : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Target size={13} />
              <span>{zh ? "熟練度優先（弱題補強）" : "Mastery-First"}</span>
            </span>
            <span className="text-[11px] opacity-70">{zh ? "到期／低熟練優先" : "Low score first"}</span>
          </button>
        </div>
      </div>

      {/* 3. Star Difficulty & Count */}
      <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {zh ? "3. 難度星數與題數（1★–5★）" : "3. Star Difficulty & Count"}
          </span>
          <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-100 border border-zinc-200">
            <button
              type="button"
              onClick={() => setSelectionMode("mixed")}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                selectionMode === "mixed"
                  ? "bg-zinc-950 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              {zh ? "混合抽取" : "Mixed Pool"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectionMode("per_star");
                // Seed non-zero initial quotas proportionally if currently all 0
                if (perStarTotal === 0 && presentStarKeys.length > 0) {
                  const seeded: Record<StarBucketKey, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
                  let remaining = Math.min(10, typeFiltered.length);
                  for (const k of presentStarKeys) {
                    if (remaining <= 0) break;
                    const take = Math.min(starCounts[k], Math.max(1, Math.floor(10 / presentStarKeys.length)));
                    seeded[k] = Math.min(take, remaining);
                    remaining -= seeded[k];
                  }
                  setStarQuotas(seeded);
                }
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                selectionMode === "per_star"
                  ? "bg-zinc-950 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              {zh ? "依星數指定題數" : "Per-Star Quota"}
            </button>
          </div>
        </div>

        {selectionMode === "mixed" ? (
          <div className="space-y-4">
            {/* Star inclusion filter pills */}
            <div className="flex flex-wrap gap-1.5">
              {presentStarKeys.map((star) => {
                const active = enabledStars.includes(star);
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => toggleStar(star)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-zinc-950 text-white border-zinc-950"
                        : "bg-zinc-50 text-zinc-500 border-zinc-200 hover:border-zinc-500"
                    }`}
                  >
                    {renderStarLabel(star)}{" "}
                    <span className="font-mono opacity-75">({starCounts[star]})</span>
                  </button>
                );
              })}
            </div>

            {/* Quick count buttons + Slider */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {QUICK_COUNTS.map((preset) => {
                    const disabled = mixedPoolCount < preset;
                    const active = !disabled && clampedMixedCount === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={disabled}
                        onClick={() => setTotalCount(preset)}
                        className={`px-3 py-1 rounded-lg border text-xs font-mono font-medium transition-colors ${
                          disabled
                            ? "bg-zinc-50 text-zinc-300 border-zinc-200 cursor-not-allowed"
                            : active
                              ? "bg-zinc-950 text-white border-zinc-950 cursor-pointer"
                              : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500 cursor-pointer"
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    disabled={mixedPoolCount === 0}
                    onClick={() => setTotalCount(mixedPoolCount)}
                    className={`px-3 py-1 rounded-lg border text-xs font-medium transition-colors ${
                      mixedPoolCount === 0
                        ? "bg-zinc-50 text-zinc-300 border-zinc-200 cursor-not-allowed"
                        : clampedMixedCount === mixedPoolCount
                          ? "bg-zinc-950 text-white border-zinc-950 cursor-pointer"
                          : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500 cursor-pointer"
                    }`}
                  >
                    {zh ? `全部 (${mixedPoolCount})` : `All (${mixedPoolCount})`}
                  </button>
                </div>

                <div className="text-sm font-mono font-bold text-zinc-950">
                  {clampedMixedCount} / {mixedPoolCount}
                </div>
              </div>

              <input
                type="range"
                min={mixedPoolCount > 0 ? 1 : 0}
                max={mixedPoolCount}
                step={1}
                disabled={mixedPoolCount === 0}
                value={clampedMixedCount}
                onChange={(e) => setTotalCount(Number(e.target.value))}
                className="w-full accent-zinc-950 cursor-pointer"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {presentStarKeys.length === 0 ? (
              <p className="text-xs text-zinc-400">
                {zh ? "所選題型目前沒有題目。" : "No questions match selected types."}
              </p>
            ) : (
              presentStarKeys.map((star) => {
                const avail = starCounts[star];
                const val = Math.min(starQuotas[star] || 0, avail);
                return (
                  <div
                    key={star}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50/60"
                  >
                    <div className="flex items-center gap-2.5 text-xs">
                      <span className="text-zinc-900 font-medium">{renderStarLabel(star)}</span>
                      <span className="font-mono text-zinc-400">
                        {zh ? `上限 ${avail} 題` : `max ${avail}`}
                      </span>
                    </div>
                    <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white overflow-hidden">
                      <button
                        type="button"
                        disabled={val <= 0}
                        onClick={() =>
                          setStarQuotas((prev) => ({ ...prev, [star]: Math.max(0, val - 1) }))
                        }
                        className="px-2.5 py-1 text-zinc-600 hover:bg-zinc-100 disabled:opacity-30 cursor-pointer"
                        aria-label="Decrease star count"
                      >
                        <Minus size={12} />
                      </button>
                      <span className="w-10 text-center font-mono text-xs font-semibold text-zinc-950">
                        {val}
                      </span>
                      <button
                        type="button"
                        disabled={val >= avail}
                        onClick={() =>
                          setStarQuotas((prev) => ({
                            ...prev,
                            [star]: Math.min(avail, val + 1),
                          }))
                        }
                        className="px-2.5 py-1 text-zinc-600 hover:bg-zinc-100 disabled:opacity-30 cursor-pointer"
                        aria-label="Increase star count"
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
            <div className="flex justify-end text-xs font-mono text-zinc-500 pt-1">
              {zh ? `合計已選 ${perStarTotal} 題` : `Total selected: ${perStarTotal}`}
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex justify-end gap-2.5 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
          >
            {zh ? "取消" : "Cancel"}
          </button>
        )}
        <button
          type="button"
          disabled={effectiveCount <= 0}
          onClick={handleStart}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer"
        >
          <Sparkles size={14} />
          <span>
            {startLabel ||
              (zh ? `開始解題（${effectiveCount} 題）` : `Start Quiz (${effectiveCount})`)}
          </span>
        </button>
      </div>
    </div>
  );
}
