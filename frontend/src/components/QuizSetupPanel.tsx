import { useEffect, useMemo, useState } from "react";
import { Clock, Minus, Play, Plus, Shuffle, Target } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import { useAdaptiveMixToggle } from "../hooks/useAdaptiveMixToggle";
import { usePhone } from "../hooks/usePhone";
import type { MentorionLang } from "../i18n";
import { offline } from "../offline/mentorion";
import type { QuestionMasteryItem, QuizQuestion } from "../types";
import { formatMix, type QuizMixPreview } from "../utils/adaptiveMix";
import { toLocalDateStr } from "../utils/date";
import { getQuestionTypeLabel } from "../utils/questionMeta";
import {
  estimateExpectedSeconds,
  isQuestionEligibleToday,
  normalizeStarBucket,
  selectQuestionsForSession,
  type QuizDifficultySelectionMode,
  type QuizOrderMode,
  type StarBucketKey,
} from "../utils/quizSelection";
import { usePaceTargets } from "../utils/usePaceTargets";
import { ExternalQuizSetup } from "./ExternalQuizSetup";
import { PhoneOptionRow } from "./PhoneOptionRow";
import { AdaptiveMixCheckbox } from "./AdaptiveMixCheckbox";

const TYPE_ORDER: QuizQuestion["type"][] = [
  "mcq",
  "multi_select",
  "true_false",
  "fill_in_blank",
  "short_answer",
  "open",
  "short_essay",
  "essay",
];

const QUICK_COUNTS = [10, 20, 30, 40] as const;
const PHONE_COUNTS = [5, 10, 15, 20, 25, 30, 40, 50] as const;
const TIME_LIMIT_PRESETS: Array<number | null> = [null, 5, 10, 15, 20, 30];
const STAR_KEYS: StarBucketKey[] = [1, 2, 3, 4, 5, 0];

async function fetchMixDraw(
  noteId: number,
  count: number,
  available: Partial<Record<QuizQuestion["type"], number>>,
  signal?: AbortSignal,
): Promise<QuizMixPreview> {
  const res = await fetch("/api/quiz/adaptive-mix/draw", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note_id: noteId, count, available }),
    signal,
  });
  if (!res.ok) {
    const { code } = (await res.json().catch(() => ({}))) as { code?: string };
    throw new Error(code ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as QuizMixPreview;
}

interface QuizSetupPanelProps {
  /** 單篇筆記的練習才傳：提供「適性配題」與「外部 AI」。綜合練習與跨筆記挑題不傳。 */
  noteId?: number;
  questions: QuizQuestion[];
  masteryMap: Record<string, QuestionMasteryItem>;
  lang: MentorionLang;
  onStart: (
    selectedQuestions: QuizQuestion[],
    options?: { timeLimitMinutes: number | null },
  ) => void;
  onCancel?: () => void;
  startLabel?: string;
}

/** Settings before a quiz. For a single note, the first choice is who asks: the question bank or an AI chat outside. */
export function QuizSetupPanel(props: QuizSetupPanelProps) {
  const { noteId, questions, lang } = props;
  const zh = lang === "zh-Hant";
  const [source, setSource] = useState<"bank" | "external">("bank");
  if (noteId === undefined) return <BankQuizSetup {...props} />;
  return (
    <div className="quiz-setup space-y-3 text-left md:space-y-4">
      <div role="radiogroup" aria-label={zh ? "用什麼考" : "Quiz with"} className="grid grid-cols-2 rounded-xl bg-zinc-100 p-1">
        {(
          [
            ["bank", zh ? "既有題庫" : "Question bank"],
            ["external", zh ? "外部 AI" : "Another AI"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={source === key}
            onClick={() => setSource(key)}
            className={`min-h-10 cursor-pointer rounded-lg text-sm font-medium transition-colors ${
              source === key ? "bg-white text-zinc-950 shadow-sm" : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {/* Hidden, not removed: switching back keeps the settings. */}
      <div className={source === "bank" ? undefined : "hidden"}>
        {questions.length > 0 ? (
          <BankQuizSetup {...props} />
        ) : (
          <p className="py-8 text-center text-sm leading-relaxed text-zinc-500">
            {zh ? "這篇筆記還沒有題目。可以到「題庫」新增，或改用外部 AI。" : "This note has no questions yet. Add some in the question bank, or use another AI."}
          </p>
        )}
      </div>
      <div className={source === "external" ? undefined : "hidden"}>
        <ExternalQuizSetup noteId={noteId} lang={lang} />
      </div>
    </div>
  );
}

function BankQuizSetup({
  noteId,
  questions,
  masteryMap,
  lang,
  onStart,
  onCancel,
  startLabel,
}: QuizSetupPanelProps) {
  const zh = lang === "zh-Hant";
  const phone = usePhone();
  const todayStr = toLocalDateStr();

  const availableTypes = useMemo(() => {
    const present = new Set(questions.map((q) => q.type));
    return TYPE_ORDER.filter((t) => present.has(t));
  }, [questions]);

  const [rawEnabledTypes, setRawEnabledTypes] = useState<QuizQuestion["type"][] | null>(null);

  const [selectionMode, setSelectionMode] = useState<QuizDifficultySelectionMode>("mixed");
  const { notifyError, notifyInfo } = useActionNotify();
  const mix = useAdaptiveMixToggle(noteId !== undefined);
  const mixChecked = noteId !== undefined && mix.enabled === true;
  // 「依難度」自己指定各星數題數，和依題型分配衝突，所以只在「混合」時套用。
  const mixActive = mixChecked && selectionMode === "mixed";

  const enabledTypes = useMemo(() => {
    if (mixActive) return availableTypes;
    const defaults = availableTypes.filter((t) =>
      ["mcq", "multi_select", "true_false", "fill_in_blank"].includes(t),
    );
    const fallback = defaults.length > 0 ? defaults : availableTypes;
    if (rawEnabledTypes === null) return fallback;
    const stillValid = rawEnabledTypes.filter((t) => availableTypes.includes(t));
    // Preserve intentional "all unchecked" (`[]`), while re-defaulting if prior picks vanished on a new bank.
    if (rawEnabledTypes.length > 0 && stillValid.length === 0) return fallback;
    return stillValid;
  }, [rawEnabledTypes, availableTypes, mixActive]);

  const [orderMode, setOrderMode] = useState<QuizOrderMode>("shuffle");
  const [onlyEligible, setOnlyEligible] = useState<boolean>(true);

  const rawTypeFiltered = useMemo(
    () => questions.filter((q) => enabledTypes.includes(q.type)),
    [questions, enabledTypes],
  );

  const eligibleQuestions = useMemo(
    () => rawTypeFiltered.filter((q) => isQuestionEligibleToday(q, masteryMap, todayStr)),
    [rawTypeFiltered, masteryMap, todayStr],
  );

  const cooldownExcludedCount = rawTypeFiltered.length - eligibleQuestions.length;
  const effectiveOnlyEligible = onlyEligible && eligibleQuestions.length > 0;

  const typeFiltered = effectiveOnlyEligible ? eligibleQuestions : rawTypeFiltered;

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
  const [rawStarQuotas, setStarQuotas] = useState<Record<StarBucketKey, number>>({
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  });
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<number | null>(null);

  const starQuotas = useMemo(() => {
    const clamped: Record<StarBucketKey, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const k of STAR_KEYS) {
      clamped[k] = Math.min(rawStarQuotas[k] || 0, starCounts[k]);
    }
    return clamped;
  }, [rawStarQuotas, starCounts]);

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

  const mixAvailable = useMemo(() => {
    const counts: Partial<Record<QuizQuestion["type"], number>> = {};
    for (const q of typeFiltered) {
      if (enabledStars.includes(normalizeStarBucket(q.difficulty))) counts[q.type] = (counts[q.type] ?? 0) + 1;
    }
    return counts;
  }, [typeFiltered, enabledStars]);

  const [mixPreview, setMixPreview] = useState<QuizMixPreview | null>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!mixActive || noteId === undefined || clampedMixedCount <= 0) return;
    const controller = new AbortController();
    // 拖動題數滑桿時等停下來再問後端。
    const timer = window.setTimeout(() => {
      fetchMixDraw(noteId, clampedMixedCount, mixAvailable, controller.signal)
        .then(setMixPreview)
        .catch(() => {
          if (!controller.signal.aborted) setMixPreview(null);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mixActive, noteId, clampedMixedCount, mixAvailable]);

  const paceTargets = usePaceTargets();
  const effectiveCount = selectionMode === "mixed" ? clampedMixedCount : perStarTotal;

  const estimatedMinutes = useMemo(() => {
    if (effectiveCount <= 0) return null;
    const activePool =
      selectionMode === "mixed"
        ? typeFiltered.filter((q) => enabledStars.includes(normalizeStarBucket(q.difficulty)))
        : typeFiltered;
    if (activePool.length === 0) return null;
    const avgSec = estimateExpectedSeconds(activePool, paceTargets) / activePool.length;
    return Math.max(1, Math.round((avgSec * effectiveCount) / 60));
  }, [selectionMode, typeFiltered, enabledStars, effectiveCount, paceTargets]);

  const toggleType = (typeId: QuizQuestion["type"]) => {
    setRawEnabledTypes((prev) => {
      const base = prev ?? enabledTypes;
      return base.includes(typeId) ? base.filter((t) => t !== typeId) : [...base, typeId];
    });
  };

  const toggleStar = (star: StarBucketKey) => {
    setEnabledStars((prev) =>
      prev.includes(star) ? prev.filter((s) => s !== star) : [...prev, star],
    );
  };

  const handleStart = async () => {
    if (effectiveCount <= 0 || starting) return;
    let typeCounts: Partial<Record<QuizQuestion["type"], number>> | undefined;
    if (mixActive && noteId !== undefined) {
      setStarting(true);
      try {
        const draw = await fetchMixDraw(noteId, clampedMixedCount, mixAvailable);
        typeCounts = Object.fromEntries(draw.items.map((i) => [i.type, i.count]));
      } catch (err) {
        if (offline.enabled && err instanceof Error && err.message === "needs_computer") {
          // The mix is computed by the backend; practising matters more than the exact proportions.
          notifyInfo(zh ? "連不到電腦，這次不用適性配題" : "Computer unreachable: starting without the adaptive mix");
        } else {
          notifyError(zh ? "適性配題計算失敗，請再試一次或取消勾選" : "Could not compute the adaptive mix. Retry or untick it.");
          return;
        }
      } finally {
        setStarting(false);
      }
    }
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
      onlyEligible: effectiveOnlyEligible,
      typeCounts,
    });
    if (picked.length > 0) onStart(picked, { timeLimitMinutes });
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

  const chooseByStar = () => {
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
  };

  const perStarRows = (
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
  );

  if (phone) {
    const counts = PHONE_COUNTS.filter((n) => n < mixedPoolCount);
    const times = [...new Set([null, estimatedMinutes, ...TIME_LIMIT_PRESETS])];
    return (
      <div className="text-left">
        {noteId !== undefined && mix.enabled !== null && (
          <button
            type="button"
            role="switch"
            aria-checked={mixChecked}
            disabled={mix.saving}
            onClick={() => void mix.toggle()}
            className="flex h-15 w-full items-center gap-3 border-b border-zinc-200 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-zinc-950">{zh ? "適性配題" : "Adaptive mix"}</span>
              <span className="block truncate text-xs text-zinc-500">
                {mixChecked && !mixActive
                  ? zh
                    ? "各自指定題數時不套用"
                    : "Off while counts are set per level"
                  : mixActive && mixPreview && clampedMixedCount > 0
                    ? formatMix(mixPreview.items, lang)
                    : zh
                      ? "依熟練度自動分配題型"
                      : "Picks question types from your mastery"}
              </span>
            </span>
            <span className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors ${mixChecked ? "justify-end bg-zinc-950" : "bg-zinc-300"}`}>
              <span className="size-6 rounded-full bg-white shadow-sm" />
            </span>
          </button>
        )}
        <div className="divide-y divide-zinc-200">
          {!mixActive && (
            <PhoneOptionRow
              multiple
              label={zh ? "題型" : "Types"}
              options={availableTypes.map((type) => ({
                key: type,
                label: getQuestionTypeLabel(type, lang),
                count: questions.filter((q) => q.type === type).length,
                selected: enabledTypes.includes(type),
                onSelect: () => toggleType(type),
              }))}
            />
          )}
          {cooldownExcludedCount > 0 && eligibleQuestions.length > 0 && (
            <PhoneOptionRow
              label={zh ? "範圍" : "Pool"}
              options={[
                { key: "due", label: zh ? "待複習" : "Due", count: eligibleQuestions.length, selected: effectiveOnlyEligible, onSelect: () => setOnlyEligible(true) },
                { key: "all", label: zh ? "包含近期答對" : "Include recent", count: rawTypeFiltered.length, selected: !effectiveOnlyEligible, onSelect: () => setOnlyEligible(false) },
              ]}
            />
          )}
          {selectionMode === "mixed" ? (
            <>
              <PhoneOptionRow
                multiple
                label={zh ? "難度" : "Level"}
                options={presentStarKeys.map((star) => ({
                  key: String(star),
                  label: star === 0 ? (zh ? "未分級" : "Unrated") : `${star} ★`,
                  count: starCounts[star],
                  selected: enabledStars.includes(star),
                  onSelect: () => toggleStar(star),
                }))}
              />
              <PhoneOptionRow
                label={zh ? "題數" : "Count"}
                options={[
                  ...counts.map((n) => ({ key: String(n), label: String(n), selected: clampedMixedCount === n, onSelect: () => setTotalCount(n) })),
                  { key: "all", label: zh ? "全部" : "All", count: mixedPoolCount, selected: mixedPoolCount > 0 && clampedMixedCount === mixedPoolCount, onSelect: () => setTotalCount(mixedPoolCount) },
                  { key: "stars", label: zh ? "每個難度各自指定" : "Set per level", selected: false, onSelect: chooseByStar },
                ]}
              />
            </>
          ) : (
            <div className="py-3">
              <div className="mb-3 flex items-center justify-between text-sm">
                <span className="text-zinc-500">{zh ? "各難度題數" : "Count per level"}</span>
                <button type="button" onClick={() => setSelectionMode("mixed")} className="min-h-10 font-medium text-zinc-900 underline underline-offset-4">
                  {zh ? "改回混合" : "Back to mixed"}
                </button>
              </div>
              {perStarRows}
            </div>
          )}
          <PhoneOptionRow
            label={zh ? "排序" : "Order"}
            options={[
              { key: "shuffle", label: zh ? "隨機" : "Shuffle", selected: orderMode === "shuffle", onSelect: () => setOrderMode("shuffle") },
              { key: "mastery", label: zh ? "弱項優先" : "Weakest first", selected: orderMode === "mastery", onSelect: () => setOrderMode("mastery") },
            ]}
          />
          <PhoneOptionRow
            label={zh ? "時間" : "Time"}
            options={times.map((limit) => ({
              key: String(limit),
              label:
                limit === null
                  ? zh
                    ? "不限時"
                    : "No limit"
                  : `${limit === estimatedMinutes ? (zh ? "建議 " : "Suggested ") : ""}${limit} ${zh ? "分" : "min"}`,
              selected: timeLimitMinutes === limit,
              onSelect: () => setTimeLimitMinutes(limit),
            }))}
          />
        </div>
        <div className="quiz-setup-actions mt-4 flex">
          <button
            type="button"
            disabled={effectiveCount <= 0 || starting || mix.saving}
            onClick={() => void handleStart()}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-950 font-medium text-white disabled:opacity-40"
          >
            <Play size={15} />
            {startLabel || (zh ? `開始測驗（${effectiveCount} 題）` : `Start (${effectiveCount})`)}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-5 space-y-5 text-left">
      {noteId !== undefined && mix.enabled !== null && (
        <AdaptiveMixCheckbox
          lang={lang}
          checked={mixChecked}
          disabled={mix.saving}
          onToggle={() => void mix.toggle()}
          detail={
            !mixActive
              ? zh
                ? "「依難度」指定題數時不套用"
                : "Not applied while counts are set by difficulty"
              : mixPreview && clampedMixedCount > 0
                ? `${zh ? "熟練度" : "Mastery"} ${mixPreview.mastery_level}/6${zh ? "：" : ": "}${formatMix(mixPreview.items, lang)}`
                : null
          }
        />
      )}

      {/* 1. Question Types */}
      {!mixActive && (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold tracking-wide text-zinc-500">
            {zh ? "題型" : "Types"}
          </span>
          <span className="text-xs font-mono text-zinc-400">
            {zh ? `${typeFiltered.length} 題` : `${typeFiltered.length} matching`}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {availableTypes.map((typeId) => {
            const active = enabledTypes.includes(typeId);
            const countForType = questions.filter((q) => q.type === typeId).length;
            const label = getQuestionTypeLabel(typeId, lang);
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
      )}

      {/* 2. Ordering Mode: Shuffle vs Mastery-First */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold tracking-wide text-zinc-500">
            {zh ? "排序" : "Order"}
          </span>
          {orderMode === "mastery" && (
            <span className="text-[11px] font-mono text-zinc-400">
              {zh ? "今日未練／低熟練優先" : "Low mastery first"}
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
              <span>{zh ? "隨機" : "Shuffle"}</span>
            </span>
            <span className="text-[11px] opacity-70">{zh ? "混合" : "Random"}</span>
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
              <span>{zh ? "弱項優先" : "Weakest First"}</span>
            </span>
            <span className="text-[11px] opacity-70">{zh ? "低熟練優先" : "Adaptive"}</span>
          </button>
        </div>

        {cooldownExcludedCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-zinc-500">
              {eligibleQuestions.length === 0
                ? zh
                  ? `符合題型的 ${rawTypeFiltered.length} 題皆在冷卻期，已顯示全部`
                  : `All ${rawTypeFiltered.length} questions are in cooldown`
                : effectiveOnlyEligible
                  ? zh
                    ? `已排除 ${cooldownExcludedCount} 題近期精熟題`
                    : `${cooldownExcludedCount} in cooldown filtered out`
                  : zh
                    ? `包含 ${cooldownExcludedCount} 題冷卻題目`
                    : `Including ${cooldownExcludedCount} in cooldown`}
            </span>
            {eligibleQuestions.length > 0 && (
              <button
                type="button"
                onClick={() => setOnlyEligible((v) => !v)}
                className={`px-3 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                  effectiveOnlyEligible
                    ? "bg-zinc-950 text-white border-zinc-950"
                    : "bg-white text-zinc-700 border-zinc-300 hover:border-zinc-900"
                }`}
              >
                {effectiveOnlyEligible
                  ? zh
                    ? `僅抽待複習 (${eligibleQuestions.length})`
                    : `Due Pool Only (${eligibleQuestions.length})`
                  : zh
                    ? `改為僅抽待複習 (${eligibleQuestions.length})`
                    : `Use Due Pool (${eligibleQuestions.length})`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 3. Star Difficulty & Count */}
      <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold tracking-wide text-zinc-500">
            {zh ? "難度與題數" : "Difficulty & Count"}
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
              {zh ? "混合" : "Mixed"}
            </button>
            <button
              type="button"
              onClick={chooseByStar}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                selectionMode === "per_star"
                  ? "bg-zinc-950 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              {zh ? "依難度" : "By Difficulty"}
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
          perStarRows
        )}
      </div>

      {/* Optional Time Limit (Presets + Clickable Estimate + Range Slider) */}
      <div className="space-y-3 pt-3 border-t border-zinc-100">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-zinc-500">
              <Clock size={13} />
              <span>{zh ? "測驗計時" : "Timer"}</span>
            </span>
            {estimatedMinutes !== null && (
              <button
                type="button"
                onClick={() => setTimeLimitMinutes(estimatedMinutes)}
                title={
                  zh
                    ? "點擊一鍵套用建議時間（依設定中的各題型時間與題數估算；低於 85% 將切換為寬容計分）"
                    : "Click to apply estimated time (from Settings pace targets; <85% switches to tight-limit grading)"
                }
                className={`px-2 py-0.5 rounded-md font-mono text-[11px] transition-colors cursor-pointer ${
                  timeLimitMinutes === estimatedMinutes
                    ? "bg-zinc-950 text-white"
                    : "bg-zinc-100 hover:bg-zinc-200 text-zinc-700"
                }`}
              >
                {zh ? `套用建議 ${estimatedMinutes} 分` : `Use ~${estimatedMinutes}m`}
              </button>
            )}
          </div>
          <div className="text-sm font-mono font-bold text-zinc-950">
            {timeLimitMinutes === null
              ? zh
                ? "不限時"
                : "No limit"
              : zh
                ? `${timeLimitMinutes} 分`
                : `${timeLimitMinutes} min`}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {TIME_LIMIT_PRESETS.map((limit) => {
            const active = timeLimitMinutes === limit;
            return (
              <button
                key={limit === null ? "none" : limit}
                type="button"
                onClick={() => setTimeLimitMinutes(limit)}
                className={`px-3 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-zinc-950 text-white border-zinc-950"
                    : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
                }`}
              >
                {limit === null
                  ? zh
                    ? "不限時"
                    : "No limit"
                  : zh
                    ? `${limit} 分`
                    : `${limit}m`}
              </button>
            );
          })}
        </div>

        <input
          type="range"
          aria-label={zh ? "自訂測驗計時（分鐘）" : "Custom quiz timer (minutes)"}
          min={1}
          max={Math.max(60, (estimatedMinutes ?? 30) * 2)}
          step={1}
          value={timeLimitMinutes ?? estimatedMinutes ?? 10}
          onChange={(e) => setTimeLimitMinutes(Number(e.target.value))}
          className="w-full accent-zinc-950 cursor-pointer"
        />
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
          disabled={effectiveCount <= 0 || starting || mix.saving}
          onClick={() => void handleStart()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer"
        >
          <Play size={13} />
          <span>
            {startLabel ||
              (zh ? `開始測驗 (${effectiveCount})` : `Start (${effectiveCount})`)}
          </span>
        </button>
      </div>
    </div>
  );
}
