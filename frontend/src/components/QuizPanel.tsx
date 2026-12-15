import { useCallback, useEffect, useState } from "react";
import { MathText } from "./MathText";
import { Check, CheckCircle2, Loader2, Lock, Send, SlidersHorizontal, Sparkles, X } from "lucide-react";
import type { Note, QuestionMasteryItem, QuizQuestion } from "../types";
import type { MentorionLang } from "../i18n";
import { toLocalDateStr } from "../utils/date";
import { isMultiSelectCorrect } from "../utils/quizSelection";
import { QuestionBankManagerModal } from "./QuestionBankManagerModal";
import { QuizSetupPanel } from "./QuizSetupPanel";

// Answer feedback is the one place Studio Minimal uses color: green for the correct
// option, red for a wrong pick (same emerald/rose as the mastery dots), each with an icon.
const RESULT_CORRECT = "bg-emerald-50 border-emerald-500 text-emerald-900 font-medium";
const RESULT_WRONG = "bg-rose-50 border-rose-400 text-rose-800";

export type { QuizQuestion } from "../types";

interface SocraticState {
  round: number;
  action: "hint" | "commit";
  hint?: string | null;
  followup_question?: string | null;
  missing_points: string[];
  sm2_rating?: number | null;
  summary: string;
  strengths: string[];
}

interface EssayGrade {
  score: number;
  is_correct?: boolean | null;
  correct_points: string[];
  corrections: string[];
  suggestions: string[];
  summary_feedback: string;
}

export interface QuizSessionSummary {
  answered: number;
  correct: number;
  wrong: number;
  total: number;
  accuracyPct: number;
  suggestedRating: number;
}

const QUIZ_TYPE_LABELS: Record<string, { zh: string; en: string }> = {
  mcq: { zh: "選擇題", en: "MCQ" },
  multi_select: { zh: "多選題", en: "Multi-select" },
  true_false: { zh: "是非題", en: "True / False" },
  fill_in_blank: { zh: "填空題", en: "Fill in Blank" },
  short_answer: { zh: "簡答題", en: "Short Answer" },
  open: { zh: "開放題", en: "Open" },
  short_essay: { zh: "短申論", en: "Short Essay" },
  essay: { zh: "申論題", en: "Essay" },
};

function getMasteryDotMeta(score: number | undefined, zh: boolean) {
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
      label: zh ? `不熟 ${score}/5` : `Weak ${score}/5`,
    };
  }
  if (score === 3) {
    return {
      dotClass: "bg-amber-400",
      textClass: "text-amber-700",
      label: zh ? "模糊 3/5" : "Fair 3/5",
    };
  }
  return {
    dotClass: "bg-emerald-500",
    textClass: "text-emerald-700",
    label: zh ? `精熟 ${score}/5` : `Mastered ${score}/5`,
  };
}

interface QuizPanelProps {
  note: Note;
  lang?: MentorionLang;
  initialQuestions?: QuizQuestion[];
  standalone?: boolean;
  isInterleaved?: boolean;
  mode?: "quiz" | "revision" | "practice";
  onPracticeLogged?: () => Promise<void> | void;
  onStatsChanged?: () => Promise<void> | void;
  onSessionSubmitted?: (summary: QuizSessionSummary) => void;
  onBackToSetup?: () => void;
  onClose: () => void;
}

function getSavedSourceDir(): string | null {
  try {
    const raw = window.localStorage.getItem("mentorion-schema-config");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { source_dir?: string };
    return parsed.source_dir || null;
  } catch {
    return null;
  }
}

export function QuizPanel({
  note,
  lang = "zh-Hant",
  initialQuestions,
  standalone,
  isInterleaved = false,
  mode = "quiz",
  onPracticeLogged,
  onStatsChanged,
  onSessionSubmitted,
  onBackToSetup,
  onClose,
}: QuizPanelProps) {
  const zh = lang === "zh-Hant";
  const isStandalone = standalone ?? !initialQuestions;

  const [questions, setQuestions] = useState<QuizQuestion[]>(initialQuestions ?? []);
  const [sessionQuestions, setSessionQuestions] = useState<QuizQuestion[]>(initialQuestions ?? []);
  const [stage, setStage] = useState<"setup" | "quiz">(initialQuestions ? "quiz" : "setup");
  const [masteryMap, setMasteryMap] = useState<Record<string, QuestionMasteryItem>>({});

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string>>({});
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const [essayDrafts, setEssayDrafts] = useState<Record<number, string>>({});
  const [fibDrafts, setFibDrafts] = useState<Record<number, string[]>>({});
  const [multiDrafts, setMultiDrafts] = useState<Record<number, string[]>>({});
  const [composerOpen, setComposerOpen] = useState(false);
  const [essayGrades, setEssayGrades] = useState<Record<number, EssayGrade>>({});
  const [gradingIdx, setGradingIdx] = useState<number | null>(null);
  const [socraticByIdx, setSocraticByIdx] = useState<Record<number, SocraticState>>({});
  const [socraticLoadingIdx, setSocraticLoadingIdx] = useState<number | null>(null);
  const [remediatingIdx, setRemediatingIdx] = useState<number | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [llmAvailable, setLlmAvailable] = useState<boolean>(true);

  const [pendingOutcomes, setPendingOutcomes] = useState<Record<number, { is_correct: boolean }>>({});
  const [submittingSession, setSubmittingSession] = useState(false);
  const [sessionSubmitted, setSessionSubmitted] = useState(false);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<null | "close" | "setup">(null);
  const [loggingPractice, setLoggingPractice] = useState(false);
  const [practiceLogged, setPracticeLogged] = useState(false);

  const displayedQuestions = initialQuestions ?? sessionQuestions;

  useEffect(() => {
    let active = true;
    fetch("/api/llm/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setLlmAvailable(Boolean(data.available));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const loadMastery = useCallback(async () => {
    try {
      const res = await fetch(`/api/questions/mastery?note_id=${note.id}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.mastery) {
        setMasteryMap(data.mastery as Record<string, QuestionMasteryItem>);
      }
    } catch {
      // non-fatal
    }
  }, [note.id]);

  useEffect(() => {
    void loadMastery();
  }, [loadMastery]);

  const resetSessionInteractions = () => {
    setSelectedAnswers({});
    setMultiDrafts({});
    setRevealed({});
    setEssayDrafts({});
    setFibDrafts({});
    setEssayGrades({});
    setSocraticByIdx({});
    setPendingOutcomes({});
    setSessionSubmitted(false);
    setPendingLeaveAction(null);
    setPracticeLogged(false);
  };

  const loadQuestions = useCallback(
    async (forceLlmOnly: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const endpoint = forceLlmOnly ? "/api/quiz/generate" : "/api/quiz/load";
        const body = forceLlmOnly
          ? {
              note_id: note.id,
              title: note.title,
              content: note.content,
              count: 3,
              question_types: ["mcq", "true_false", "fill_in_blank"],
              language: lang,
            }
          : {
              note_id: note.id,
              title: note.title,
              content: note.content,
              source_dir: getSavedSourceDir(),
              generate_if_empty: true,
              count: 3,
              question_types: ["mcq", "true_false", "fill_in_blank"],
              language: lang,
            };

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Failed to load questions");
        const qs = (data.questions || []) as QuizQuestion[];
        setQuestions(qs);
        resetSessionInteractions();
        if (!initialQuestions) {
          setStage("setup");
        }
        setLoadedOnce(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [initialQuestions, lang, note.content, note.id, note.title],
  );

  useEffect(() => {
    if (initialQuestions && initialQuestions.length > 0) {
      setQuestions(initialQuestions);
      setSessionQuestions(initialQuestions);
      resetSessionInteractions();
      setStage("quiz");
      setLoadedOnce(true);
      return;
    }
    void loadQuestions(false);
  }, [initialQuestions, loadQuestions]);

  const recordAttempt = (
    idx: number,
    _q: QuizQuestion,
    opts: { is_correct?: boolean; mastery_rating?: number },
  ) => {
    let resolvedCorrect: boolean | null = null;
    if (typeof opts.is_correct === "boolean") {
      resolvedCorrect = opts.is_correct;
    } else if (typeof opts.mastery_rating === "number") {
      resolvedCorrect = opts.mastery_rating >= 3;
    }
    if (resolvedCorrect === null) return;
    setPendingOutcomes((prev) => ({ ...prev, [idx]: { is_correct: resolvedCorrect } }));
  };

  const handleRequestLeave = (target: "close" | "setup") => {
    if (stage === "quiz" && Object.keys(pendingOutcomes).length > 0 && !sessionSubmitted) {
      setPendingLeaveAction(target);
      return;
    }
    if (target === "setup") {
      setStage("setup");
    } else {
      onClose();
    }
  };

  const handleSubmitSession = async () => {
    const entries = Object.entries(pendingOutcomes);
    if (entries.length === 0 || submittingSession || sessionSubmitted) return;
    setSubmittingSession(true);
    setError(null);

    const totalCount = displayedQuestions.length;
    const answeredCount = entries.length;
    const correctCount = entries.filter(([, v]) => v.is_correct).length;
    const wrongCount = entries.filter(([, v]) => !v.is_correct).length;
    const accuracyPct = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
    const suggestedRating =
      accuracyPct >= 90 ? 5 : accuracyPct >= 75 ? 4 : accuracyPct >= 55 ? 3 : accuracyPct >= 35 ? 2 : 1;

    try {
      const items = entries.map(([rawIdx, outcome]) => {
        const idx = Number(rawIdx);
        const q = displayedQuestions[idx];
        const qid = q?.id || `temp_${q?.owner_note_id ?? note.id}_${idx}`;
        return {
          note_id: q?.owner_note_id ?? note.id,
          question_id: qid,
          difficulty_stars:
            typeof q?.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5
              ? Math.round(q.difficulty)
              : null,
          is_correct: outcome.is_correct,
          mode,
        };
      });

      const res = await fetch("/api/questions/attempts/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || "Failed to submit quiz results");
      }
      const data = await res.json();
      if (data && data.mastery) {
        setMasteryMap((prev) => ({
          ...prev,
          ...(data.mastery as Record<string, QuestionMasteryItem>),
        }));
      }
      setPendingLeaveAction(null);
      setSessionSubmitted(true);
      onSessionSubmitted?.({
        answered: answeredCount,
        correct: correctCount,
        wrong: wrongCount,
        total: totalCount,
        accuracyPct,
        suggestedRating,
      });
      await onStatsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingSession(false);
    }
  };

  const handleGradeEssay = async (idx: number, q: QuizQuestion) => {
    const answerText = (essayDrafts[idx] || "").trim();
    if (!answerText) return;
    setGradingIdx(idx);
    setError(null);
    try {
      const res = await fetch("/api/quiz/grade-essay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          title: note.title,
          content: note.content,
          prompt: q.prompt,
          user_answer: answerText,
          reference_points:
            q.reference_points && q.reference_points.length > 0
              ? q.reference_points
              : q.rubric && q.rubric.length > 0
                ? q.rubric
                : q.answer
                  ? [String(q.answer)]
                  : [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to grade essay");
      const grade = data as EssayGrade;
      const passed =
        typeof grade.is_correct === "boolean" ? grade.is_correct : grade.score >= 3;
      setEssayGrades((prev) => ({ ...prev, [idx]: grade }));
      setRevealed((prev) => ({ ...prev, [idx]: true }));
      void recordAttempt(idx, q, {
        is_correct: passed,
        mastery_rating: Math.max(1, Math.min(5, Math.round(grade.score))),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGradingIdx(null);
    }
  };

  const handleSocraticProbe = async (idx: number, q: QuizQuestion) => {
    const answerText = (essayDrafts[idx] || "").trim();
    if (!answerText) return;
    setSocraticLoadingIdx(idx);
    setError(null);
    const nextRound = (socraticByIdx[idx]?.round || 0) + 1;
    try {
      const res = await fetch("/api/coach/socratic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          title: note.title,
          content: note.content,
          prompt: q.prompt,
          user_answer: answerText,
          reference_points: q.reference_points || q.rubric || [],
          round_number: Math.min(3, nextRound),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to run Socratic probe");
      setSocraticByIdx((prev) => ({
        ...prev,
        [idx]: {
          round: nextRound,
          action: data.action,
          hint: data.hint,
          followup_question: data.followup_question,
          missing_points: data.missing_points || [],
          sm2_rating: data.sm2_rating,
          summary: data.summary || "",
          strengths: data.strengths || [],
        },
      }));
      if (data.action === "commit") {
        setRevealed((prev) => ({ ...prev, [idx]: true }));
        const sm2 = typeof data.sm2_rating === "number" ? data.sm2_rating : undefined;
        void recordAttempt(idx, q, {
          is_correct: sm2 !== undefined ? sm2 >= 3 : undefined,
          mastery_rating: sm2 !== undefined ? Math.max(1, Math.min(5, Math.round(sm2))) : undefined,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSocraticLoadingIdx(null);
    }
  };

  const handleRemediate = async (idx: number, q: QuizQuestion, userAnswer: string, gapNotes = "") => {
    setRemediatingIdx(idx);
    setError(null);
    try {
      const res = await fetch("/api/coach/remediate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          missed_prompt: q.prompt,
          user_answer: userAnswer,
          gap_notes: gapNotes,
          count: 2,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to generate remediation questions");
      const added = (data.added_questions || []) as QuizQuestion[];
      if (added.length > 0) {
        setQuestions((prev) => [...prev, ...added]);
        setSessionQuestions((prev) => [...prev, ...added]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemediatingIdx(null);
    }
  };

  const handleLogPractice = async () => {
    if (loggingPractice || practiceLogged) return;
    setLoggingPractice(true);
    setError(null);
    try {
      const res = await fetch("/api/tasks/practice-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isInterleaved
            ? {
                note_id: null,
                scheduled_date: toLocalDateStr(),
                questions_answered: Object.keys(pendingOutcomes).length,
                title: "綜合強化練習 · Interleaved Recall",
              }
            : {
                note_id: note.id,
                scheduled_date: toLocalDateStr(),
                questions_answered: Object.keys(pendingOutcomes).length,
              },
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Failed to log practice task");
      setPracticeLogged(true);
      await onPracticeLogged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoggingPractice(false);
    }
  };

  return (
    <div className="space-y-5">
      {!initialQuestions && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold font-display text-zinc-950">
              {zh ? "主動回憶測驗" : "Active Recall Quiz"}
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              {zh
                ? "集中題庫 · 去重出題 · 熟練度追蹤"
                : "Centralized bank · deduplicated generation · mastery tracking."}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-300 bg-white hover:border-zinc-900 text-zinc-900 transition-colors cursor-pointer"
            >
              <SlidersHorizontal size={13} />
              <span>{zh ? "題庫" : "Question Bank"}</span>
            </button>
            <button
              type="button"
              onClick={() => handleRequestLeave("close")}
              className="p-2 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
              title={zh ? "關閉" : "Close"}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {composerOpen && (
        <QuestionBankManagerModal
          note={note}
          lang={lang}
          onChanged={() => void loadQuestions(false)}
          onClose={() => setComposerOpen(false)}
        />
      )}

      {!llmAvailable && !initialQuestions && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-xs text-zinc-600">
          <Lock size={13} className="shrink-0 text-zinc-500" />
          <span>{zh ? "未偵測到任何 LLM API Key" : "No LLM API key detected"}</span>
        </div>
      )}

      {error && !(!llmAvailable && /api key/i.test(error)) && (
        <div className="px-4 py-3 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-700">
          {error}
        </div>
      )}

      {loading && (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-500">
          <Loader2 size={15} className="animate-spin" />
          <span>{zh ? "載入題庫中..." : "Loading questions..."}</span>
        </div>
      )}

      {(loadedOnce || (!llmAvailable && Boolean(error && /api key/i.test(error)))) &&
        questions.length === 0 &&
        !loading && (
          <div className="px-5 py-6 rounded-xl border border-zinc-200 bg-zinc-50 text-sm text-zinc-500">
            {zh ? (
              <>
                目前尚無題目，點擊 <strong className="text-zinc-900">題庫</strong> 新增或生成題目。
              </>
            ) : (
              <>
                No questions yet. Open <strong className="text-zinc-900">Question Bank</strong> to add or generate questions.
              </>
            )}
          </div>
        )}

      {/* UNIFIED STAGE A: QUIZ SETUP PANEL */}
      {!initialQuestions && stage === "setup" && questions.length > 0 && !loading && (
        <QuizSetupPanel
          questions={questions}
          masteryMap={masteryMap}
          lang={lang}
          onCancel={onClose}
          onStart={(picked) => {
            setSessionQuestions(picked);
            resetSessionInteractions();
            setStage("quiz");
          }}
        />
      )}

      {/* Unsaved Quiz Warning Banner */}
      {pendingLeaveAction && (
        <div className="rounded-xl border border-zinc-900 bg-zinc-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-medium text-zinc-900">
            {zh
              ? `尚有 ${Object.keys(pendingOutcomes).length} 題未提交，離開將不記錄本次作答。`
              : `You have ${Object.keys(pendingOutcomes).length} unsubmitted answer(s); leaving will discard them.`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingLeaveAction(null)}
              className="px-3 py-1.5 rounded-lg bg-zinc-950 text-white font-medium cursor-pointer"
            >
              {zh ? "繼續作答" : "Keep Answering"}
            </button>
            <button
              type="button"
              onClick={() => {
                const target = pendingLeaveAction;
                setPendingLeaveAction(null);
                resetSessionInteractions();
                if (target === "setup") {
                  setStage("setup");
                } else {
                  onClose();
                }
              }}
              className="px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:border-zinc-900 font-medium cursor-pointer"
            >
              {zh ? "捨棄並離開" : "Discard & Leave"}
            </button>
          </div>
        </div>
      )}

      {/* UNIFIED STAGE B: ACTIVE QUIZ QUESTIONS */}
      {stage === "quiz" && displayedQuestions.length > 0 && (
        <div className="space-y-4">
          {!initialQuestions && (
            <div className="flex items-center justify-between gap-2 pb-1">
              <button
                type="button"
                onClick={() => handleRequestLeave("setup")}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
              >
                ← {zh ? "返回題目設定" : "Back to Quiz Setup"}
              </button>
              <span className="text-xs font-mono text-zinc-400">
                {zh ? `本次共 ${displayedQuestions.length} 題` : `${displayedQuestions.length} questions`}
              </span>
            </div>
          )}

          {displayedQuestions.map((q, idx) => {
            const chosen = selectedAnswers[idx];
            const isRevealed = !!revealed[idx];
            const isEssay = q.type === "short_essay" || q.type === "essay";
            const isFreeText =
              q.type === "short_answer" || q.type === "open" || isEssay;
            const grade = essayGrades[idx];
            const qid = q.id || `temp_${note.id}_${idx}`;
            const qMastery = masteryMap[qid];
            const pendingOutcome = pendingOutcomes[idx];
            const displayScore =
              pendingOutcome && !sessionSubmitted
                ? pendingOutcome.is_correct
                  ? Math.min(5, (qMastery?.mastery_score ?? 0) + 1)
                  : Math.max(0, (qMastery?.mastery_score ?? 0) - 1)
                : qMastery?.mastery_score;
            const masteryMeta = getMasteryDotMeta(displayScore, zh);
            const diffStars =
              typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5
                ? Math.round(q.difficulty)
                : null;

            return (
              <div
                key={q.id || idx}
                className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono">
                    <span className="font-semibold text-zinc-900">#{idx + 1}</span>
                    <span>·</span>
                    <span className="font-sans">
                      {QUIZ_TYPE_LABELS[q.type]?.[zh ? "zh" : "en"] || q.type}
                    </span>
                    {diffStars !== null && (
                      <>
                        <span>·</span>
                        <span
                          className="text-zinc-800 tracking-tight"
                          title={zh ? `難度 ${diffStars}/5` : `Difficulty ${diffStars}/5`}
                        >
                          {"★".repeat(diffStars)}
                          <span className="text-zinc-300">{"★".repeat(5 - diffStars)}</span>
                        </span>
                      </>
                    )}
                    {q.owner_note_title && (
                      <span className="ml-1 px-2 py-0.5 rounded bg-zinc-950 text-white font-sans font-medium max-w-[180px] truncate">
                        {q.owner_note_title}
                      </span>
                    )}
                    {q.owner_note_pattern && (
                      <span className="px-1.5 py-0.5 rounded border border-zinc-200 bg-white text-zinc-600">
                        {q.owner_note_pattern === "A"
                          ? "2ⁿ"
                          : q.owner_note_pattern === "B"
                            ? "3ⁿ"
                            : "SM-2"}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${masteryMeta.textClass}`}
                      title={zh ? "目前熟練度" : "Mastery"}
                    >
                      <span className={`w-2 h-2 rounded-full shrink-0 ${masteryMeta.dotClass}`} />
                      <span>{masteryMeta.label}</span>
                    </span>
                  </div>
                </div>

                <p className="text-[15.5px] font-medium text-zinc-950 leading-relaxed">
                  <MathText text={q.prompt} />
                </p>

                {q.type === "mcq" && q.options && (
                  <div className="space-y-2">
                    {q.options.map((opt) => {
                      const isPicked = chosen === opt;
                      const isCorrect = opt === String(q.answer);
                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={isRevealed}
                          onClick={() => {
                            if (isRevealed) return;
                            setSelectedAnswers((prev) => ({ ...prev, [idx]: opt }));
                            setRevealed((prev) => ({ ...prev, [idx]: true }));
                            void recordAttempt(idx, q, { is_correct: isCorrect });
                          }}
                          className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border text-left text-[14px] transition-colors ${
                            isRevealed ? "cursor-default" : "cursor-pointer"
                          } ${
                            isRevealed && isCorrect
                              ? RESULT_CORRECT
                              : isPicked && isRevealed && !isCorrect
                                ? RESULT_WRONG
                                : isRevealed
                                  ? "bg-white border-zinc-200 text-zinc-500"
                                  : "bg-white border-zinc-200 hover:border-zinc-400 text-zinc-800"
                          }`}
                        >
                          <MathText text={opt} />
                          {isRevealed && isCorrect && <Check size={15} className="shrink-0" />}
                          {isRevealed && isPicked && !isCorrect && <X size={15} className="shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {q.type === "multi_select" && q.options && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-mono text-zinc-400">
                      {zh ? "可複選：選出所有正確答案" : "Select all that apply"}
                    </p>
                    {q.options.map((opt) => {
                      const picked = (multiDrafts[idx] || []).includes(opt);
                      const isCorrect = (q.answers || []).includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          role="checkbox"
                          aria-checked={picked}
                          disabled={isRevealed}
                          onClick={() => {
                            if (isRevealed) return;
                            setMultiDrafts((prev) => {
                              const cur = prev[idx] || [];
                              return {
                                ...prev,
                                [idx]: cur.includes(opt) ? cur.filter((o) => o !== opt) : [...cur, opt],
                              };
                            });
                          }}
                          className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left text-[14px] transition-colors ${
                            isRevealed ? "cursor-default" : "cursor-pointer"
                          } ${
                            isRevealed && isCorrect
                              ? RESULT_CORRECT
                              : isRevealed && picked && !isCorrect
                                ? RESULT_WRONG
                                : isRevealed
                                  ? "bg-white border-zinc-200 text-zinc-500"
                                  : picked
                                    ? "bg-zinc-100 border-zinc-900 text-zinc-950"
                                    : "bg-white border-zinc-200 hover:border-zinc-400 text-zinc-800"
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <span
                              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                picked ? "border-current" : "border-zinc-300"
                              }`}
                            >
                              {picked && <Check size={12} />}
                            </span>
                            <MathText text={opt} />
                          </span>
                          {isRevealed && isCorrect && !picked && (
                            <span className="text-[11px] font-mono">{zh ? "漏選" : "missed"}</span>
                          )}
                        </button>
                      );
                    })}
                    {!isRevealed && (
                      <button
                        type="button"
                        disabled={(multiDrafts[idx] || []).length === 0}
                        onClick={() => {
                          const picked = multiDrafts[idx] || [];
                          setSelectedAnswers((prev) => ({ ...prev, [idx]: picked.join(" / ") }));
                          setRevealed((prev) => ({ ...prev, [idx]: true }));
                          void recordAttempt(idx, q, { is_correct: isMultiSelectCorrect(picked, q.answers) });
                        }}
                        className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
                      >
                        {zh ? "檢查答案" : "Check"}
                      </button>
                    )}
                  </div>
                )}

                {q.type === "fill_in_blank" && q.blanks && q.blanks.length > 0 && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {q.blanks.map((expected, bIdx) => {
                        const val = (fibDrafts[idx] || [])[bIdx] || "";
                        const isCorrect =
                          isRevealed &&
                          val.trim().toLowerCase() === expected.trim().toLowerCase();
                        return (
                          <div key={bIdx} className="space-y-1">
                            <label className="text-[11px] font-mono text-zinc-400 block">
                              {zh ? `空格 ${bIdx + 1}` : `Blank #${bIdx + 1}`}
                            </label>
                            <input
                              type="text"
                              disabled={isRevealed}
                              value={val}
                              onChange={(e) => {
                                const nextArr = [...(fibDrafts[idx] || [])];
                                nextArr[bIdx] = e.target.value;
                                setFibDrafts((prev) => ({ ...prev, [idx]: nextArr }));
                              }}
                              placeholder={zh ? "輸入答案..." : `Blank #${bIdx + 1}...`}
                              className={`w-full px-3.5 py-2 rounded-xl border text-sm focus:outline-none ${
                                isRevealed
                                  ? isCorrect
                                    ? RESULT_CORRECT
                                    : RESULT_WRONG
                                  : "bg-white border-zinc-200 focus:border-zinc-900 text-zinc-900"
                              }`}
                            />
                            {isRevealed && !isCorrect && (
                              <div className="text-xs font-mono text-zinc-600">
                                → <strong className="text-emerald-800"><MathText text={expected} /></strong>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {!isRevealed && (
                      <button
                        type="button"
                        onClick={() => {
                          setRevealed((prev) => ({ ...prev, [idx]: true }));
                          const allRight = (q.blanks || []).every(
                            (expected, bi) =>
                              ((fibDrafts[idx] || [])[bi] || "").trim().toLowerCase() ===
                              expected.trim().toLowerCase(),
                          );
                          void recordAttempt(idx, q, { is_correct: allRight });
                        }}
                        className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
                      >
                        {zh ? "檢查答案" : "Check"}
                      </button>
                    )}
                  </div>
                )}

                {q.type === "true_false" && (
                  <div className="flex gap-3">
                    {(["true", "false"] as const).map((val) => {
                      const isCorrect = String(q.answer) === val;
                      const isPicked = chosen === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          disabled={isRevealed}
                          onClick={() => {
                            if (isRevealed) return;
                            setSelectedAnswers((prev) => ({ ...prev, [idx]: val }));
                            setRevealed((prev) => ({ ...prev, [idx]: true }));
                            void recordAttempt(idx, q, { is_correct: isCorrect });
                          }}
                          className={`px-5 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                            isRevealed ? "cursor-default" : "cursor-pointer"
                          } ${
                            isRevealed && isCorrect
                              ? RESULT_CORRECT
                              : isPicked && isRevealed && !isCorrect
                                ? RESULT_WRONG
                                : isRevealed
                                  ? "bg-white border-zinc-200 text-zinc-500"
                                  : "bg-white border-zinc-200 hover:border-zinc-400 text-zinc-800"
                          }`}
                        >
                          {val === "true" ? (zh ? "正確" : "True") : zh ? "錯誤" : "False"}
                        </button>
                      );
                    })}
                  </div>
                )}

                {isFreeText && (() => {
                  const freeTextLocked = Boolean(grade) || Boolean(pendingOutcomes[idx]);
                  const aiPassed = grade
                    ? typeof grade.is_correct === "boolean"
                      ? grade.is_correct
                      : grade.score >= 3
                    : false;
                  return (
                  <div className="space-y-3">
                    <textarea
                      rows={q.type === "essay" ? 5 : isEssay ? 3 : 2}
                      disabled={freeTextLocked}
                      value={essayDrafts[idx] || ""}
                      onChange={(e) =>
                        setEssayDrafts((prev) => ({ ...prev, [idx]: e.target.value }))
                      }
                      placeholder={zh ? "輸入你的作答內容..." : "Write your answer..."}
                      className="w-full px-4 py-3 rounded-xl border border-zinc-200 bg-white focus:border-zinc-900 focus:outline-none disabled:bg-zinc-100 disabled:text-zinc-600 text-sm leading-relaxed"
                    />
                    <div className="flex flex-wrap items-center gap-2.5">
                      {llmAvailable && (
                        <button
                          type="button"
                          disabled={gradingIdx === idx || freeTextLocked || !(essayDrafts[idx] || "").trim()}
                          onClick={() => void handleGradeEssay(idx, q)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer"
                        >
                          {gradingIdx === idx ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Send size={13} />
                          )}
                          <span>{zh ? "AI 批改" : "Grade"}</span>
                        </button>
                      )}
                      {llmAvailable && isEssay && (
                        <button
                          type="button"
                          disabled={socraticLoadingIdx === idx || freeTextLocked || !(essayDrafts[idx] || "").trim()}
                          onClick={() => void handleSocraticProbe(idx, q)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-300 bg-white hover:border-zinc-900 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-800 text-xs font-medium cursor-pointer"
                        >
                          {socraticLoadingIdx === idx ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Sparkles size={13} />
                          )}
                          <span>{zh ? "引導提示" : "Hint"}</span>
                        </button>
                      )}
                      {!isRevealed && (
                        <button
                          type="button"
                          onClick={() => setRevealed((prev) => ({ ...prev, [idx]: true }))}
                          className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400 text-xs font-medium text-zinc-700 cursor-pointer"
                        >
                          {zh ? "顯示答案" : "Show Answer"}
                        </button>
                      )}
                    </div>

                    {socraticByIdx[idx] && (
                      <div className="rounded-xl border border-zinc-300 bg-white p-4 space-y-2 text-sm">
                        <div className="flex items-center justify-between text-xs font-mono uppercase tracking-wider text-zinc-500">
                          <span>
                            {zh ? `引導回合 ${socraticByIdx[idx].round}` : `Round ${socraticByIdx[idx].round}`}
                          </span>
                          {socraticByIdx[idx].action === "commit" &&
                            socraticByIdx[idx].sm2_rating !== null &&
                            socraticByIdx[idx].sm2_rating !== undefined && (
                              <span className="px-2.5 py-0.5 rounded-full bg-zinc-950 text-white font-semibold">
                                {zh ? `評分 ${socraticByIdx[idx].sm2_rating}/5` : `${socraticByIdx[idx].sm2_rating}/5`}
                              </span>
                            )}
                        </div>
                        <p className="text-zinc-800">{socraticByIdx[idx].summary}</p>
                        {socraticByIdx[idx].hint && (
                          <p className="text-xs text-zinc-600">
                            <strong className="text-zinc-900">{zh ? "提示：" : "Hint: "}</strong>
                            {socraticByIdx[idx].hint}
                          </p>
                        )}
                        {socraticByIdx[idx].followup_question && (
                          <p className="text-xs font-medium text-zinc-900 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2">
                            {zh ? "追問：" : "Follow-up: "}
                            {socraticByIdx[idx].followup_question}
                          </p>
                        )}
                      </div>
                    )}

                    {grade && (
                      <div className="rounded-xl border border-zinc-300 bg-white p-4 space-y-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-zinc-950">
                            {zh ? "AI 批改結果" : "AI Evaluation"}
                          </span>
                          <div className="flex items-center gap-1.5 font-mono text-xs">
                            <span
                              className={`px-2.5 py-1 rounded-full font-semibold ${
                                aiPassed
                                  ? "bg-zinc-950 text-white"
                                  : "bg-zinc-200 text-zinc-800"
                              }`}
                            >
                              {aiPassed ? (zh ? "答對" : "Mastered") : zh ? "未熟" : "Needs Review"}
                            </span>
                            <span className="px-2.5 py-1 rounded-full border border-zinc-300 bg-zinc-50 text-zinc-800 font-semibold">
                              {zh ? `評分 ${grade.score} / 5` : `Score: ${grade.score} / 5`}
                            </span>
                          </div>
                        </div>
                        <p className="text-zinc-700 leading-relaxed">{grade.summary_feedback}</p>
                        {grade.correct_points.length > 0 && (
                          <div>
                            <div className="text-xs font-semibold tracking-wide text-zinc-500 mb-1">
                              {zh ? "正確要點" : "Correct"}
                            </div>
                            <ul className="list-disc pl-5 space-y-0.5 text-zinc-700">
                              {grade.correct_points.map((pt, i) => (
                                <li key={i}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {grade.corrections.length > 0 && (
                          <div>
                            <div className="text-xs font-semibold tracking-wide text-zinc-500 mb-1">
                              {zh ? "待補強" : "Gaps"}
                            </div>
                            <ul className="list-disc pl-5 space-y-0.5 text-zinc-700">
                              {grade.corrections.map((pt, i) => (
                                <li key={i}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {grade.suggestions.length > 0 && (
                          <div>
                            <div className="text-xs font-semibold tracking-wide text-zinc-500 mb-1">
                              {zh ? "建議" : "Suggestions"}
                            </div>
                            <ul className="list-disc pl-5 space-y-0.5 text-zinc-600">
                              {grade.suggestions.map((pt, i) => (
                                <li key={i}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })()}

                {isRevealed && (
                  <div className="pt-3 border-t border-zinc-200 space-y-3 text-[14px] text-zinc-700">
                    {q.type === "short_answer" && q.answer && (
                      <p>
                        <strong className="text-zinc-950">
                          {zh ? "參考答案：" : "Answer: "}
                        </strong>
                        {String(q.answer)}
                      </p>
                    )}
                    {q.reference_points && q.reference_points.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1">
                        {q.reference_points.map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                    )}
                    {q.explanation && (
                      <p className="text-zinc-500 leading-relaxed"><MathText text={q.explanation} /></p>
                    )}

                    {/* Binary Self-Check for all Free-Text types when not AI-graded */}
                    {isFreeText && !grade && (() => {
                      const selfCheckLocked = Boolean(pendingOutcomes[idx]);
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] font-medium text-zinc-500">
                            {zh ? "自我檢核" : "Self-check"}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={selfCheckLocked}
                              onClick={() => {
                                if (selfCheckLocked) return;
                                void recordAttempt(idx, q, { is_correct: true });
                              }}
                              className={`px-3 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                selfCheckLocked ? "cursor-default" : "cursor-pointer"
                              } ${
                                pendingOutcomes[idx]?.is_correct === true
                                  ? RESULT_CORRECT
                                  : selfCheckLocked
                                    ? "bg-zinc-50 text-zinc-400 border-zinc-200"
                                    : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
                              }`}
                            >
                              {zh ? "答對" : "Got it"}
                            </button>
                            <button
                              type="button"
                              disabled={selfCheckLocked}
                              onClick={() => {
                                if (selfCheckLocked) return;
                                void recordAttempt(idx, q, { is_correct: false });
                              }}
                              className={`px-3 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                selfCheckLocked ? "cursor-default" : "cursor-pointer"
                              } ${
                                pendingOutcomes[idx]?.is_correct === false
                                  ? RESULT_WRONG
                                  : selfCheckLocked
                                    ? "bg-zinc-50 text-zinc-400 border-zinc-200"
                                    : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
                              }`}
                            >
                              {zh ? "未熟" : "Missed"}
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {((q.type === "mcq" && chosen && chosen !== String(q.answer)) ||
                      (q.type === "multi_select" && chosen && !isMultiSelectCorrect(multiDrafts[idx] || [], q.answers)) ||
                      (q.type === "true_false" && chosen && chosen !== String(q.answer)) ||
                      (grade && grade.score <= 2)) && (
                      <div className="pt-1">
                        <button
                          type="button"
                          disabled={!llmAvailable || remediatingIdx === idx}
                          onClick={() =>
                            void handleRemediate(
                              idx,
                              q,
                              isEssay ? essayDrafts[idx] || "" : chosen || "",
                              grade ? grade.corrections.join("; ") : "",
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-900 bg-white hover:bg-zinc-950 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed text-zinc-900 text-xs font-medium transition-colors cursor-pointer"
                        >
                          {remediatingIdx === idx ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : !llmAvailable ? (
                            <Lock size={13} />
                          ) : (
                            <Sparkles size={13} />
                          )}
                          <span>{zh ? "AI 補強出題" : "Generate Follow-up"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Session Submit Bar & Result Summary */}
          {(() => {
            const totalCount = displayedQuestions.length;
            const entries = Object.values(pendingOutcomes);
            const answeredCount = entries.length;
            const correctCount = entries.filter((v) => v.is_correct).length;
            const wrongCount = entries.filter((v) => !v.is_correct).length;
            const unansweredCount = Math.max(0, totalCount - answeredCount);
            const accuracyPct = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
            const suggestedRating =
              accuracyPct >= 90 ? 5 : accuracyPct >= 75 ? 4 : accuracyPct >= 55 ? 3 : accuracyPct >= 35 ? 2 : 1;

            if (!sessionSubmitted) {
              return (
                <div className="pt-4 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-mono text-zinc-500">
                    {zh
                      ? `進度 ${answeredCount} / ${totalCount}`
                      : `${answeredCount} / ${totalCount} answered`}
                  </div>
                  <button
                    type="button"
                    disabled={answeredCount === 0 || submittingSession}
                    onClick={() => void handleSubmitSession()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
                  >
                    {submittingSession ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={14} />
                    )}
                    <span>
                      {zh ? "提交測驗" : "Submit"}
                    </span>
                  </button>
                </div>
              );
            }

            return (
              <div className="rounded-2xl border border-zinc-900 bg-zinc-50 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold font-display text-zinc-950">
                      {zh ? "本次測驗結果總結" : "Session Result Summary"}
                    </h4>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {zh
                        ? `答對 ${correctCount} 題 · 答錯 ${wrongCount} 題 · 未作答 ${unansweredCount} 題`
                        : `${correctCount} correct · ${wrongCount} wrong · ${unansweredCount} skipped`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-zinc-950 text-white font-semibold">
                      {accuracyPct}% ({correctCount}/{answeredCount})
                    </span>
                    <span className="px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-zinc-800">
                      {zh ? `建議 SM-2: ${suggestedRating}/5` : `Suggested: ${suggestedRating}/5`}
                    </span>
                  </div>
                </div>

                {/* Question mastery dot strip */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {displayedQuestions.map((dq, qIdx) => {
                    const dqId = dq.id || `temp_${note.id}_${qIdx}`;
                    const dqMeta = getMasteryDotMeta(masteryMap[dqId]?.mastery_score, zh);
                    return (
                      <span
                        key={dqId}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-200 bg-white text-[11px] font-mono text-zinc-700"
                        title={`Q${qIdx + 1}: ${dqMeta.label}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${dqMeta.dotClass}`} />
                        <span>Q{qIdx + 1}</span>
                      </span>
                    );
                  })}
                </div>

                {(isStandalone && !initialQuestions) || isInterleaved ? (
                  <div className="pt-2 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (isInterleaved && onBackToSetup) {
                            onBackToSetup();
                          } else {
                            setStage("setup");
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
                      >
                        {zh ? "重新設定並再練一次" : "Practice Again"}
                      </button>
                      {!isInterleaved && (
                        <button
                          type="button"
                          onClick={onClose}
                          className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
                        >
                          {zh ? "關閉" : "Close"}
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={loggingPractice || practiceLogged}
                      onClick={() => void handleLogPractice()}
                      className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium transition-colors ${
                        practiceLogged
                          ? "bg-zinc-100 text-zinc-700 border border-zinc-300 cursor-default"
                          : "bg-zinc-950 hover:bg-zinc-800 text-white cursor-pointer"
                      }`}
                    >
                      {loggingPractice ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <CheckCircle2 size={14} />
                      )}
                      <span>
                        {practiceLogged
                          ? zh
                            ? "已記錄練習"
                            : "Logged"
                          : zh
                            ? "記錄練習"
                            : "Log Practice"}
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-600 pt-1 border-t border-zinc-200">
                    {zh
                      ? `已依本次作答表現自動帶入下方 SM-2 建議評分（${suggestedRating} / 5），可直接微調並完成本次複習。`
                      : `Suggested SM-2 rating (${suggestedRating} / 5) has been pre-filled below.`}
                  </p>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
