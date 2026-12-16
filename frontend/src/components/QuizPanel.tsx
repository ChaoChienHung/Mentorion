import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { MathText } from "./MathText";
import { Check, CheckCircle2, ChevronDown, ChevronUp, Clock, Loader2, Lock, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { useToast } from "../context/toastContext";
import type { Note, QuestionMasteryItem, QuizQuestion } from "../types";
import type { MentorionLang } from "../i18n";
import { formatQuizDuration, toLocalDateStr } from "../utils/date";
import {
  computeSuggestedSm2Rating,
  isFillInBlankCorrect,
  isMultiSelectCorrect,
  resolveFreeTextReference,
  splitBlankVariants,
} from "../utils/quizSelection";
import { usePaceTargets } from "../utils/usePaceTargets";
import { QuestionBankManagerModal } from "./QuestionBankManagerModal";
import { QuestionExplainDrawer } from "./QuestionExplainDrawer";
import { QuestionGradeDrawer } from "./QuestionGradeDrawer";
import { QuestionRemediateDrawer } from "./QuestionRemediateDrawer";
import { QuizProgressNav, type QuizProgressItem } from "./QuizProgressNav";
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
  elapsedSeconds?: number;
}

export type { QuizProgressItem };

export interface QuizHudState {
  answeredCount: number;
  totalCount: number;
  questions: QuizProgressItem[];
  elapsedSeconds: number;
  timeLimitSeconds: number | null;
  submittingSession: boolean;
  sessionSubmitted: boolean;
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
  timeLimitMinutes?: number | null;
  timerPaused?: boolean;
  externalHud?: boolean;
  onHudStateChange?: (hud: QuizHudState) => void;
  submitTriggerRef?: MutableRefObject<(() => void) | null>;
  jumpToQuestionRef?: MutableRefObject<((index: number) => void) | null>;
  collapseQuestionsOnSubmit?: boolean;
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
  timeLimitMinutes,
  timerPaused = false,
  externalHud = false,
  onHudStateChange,
  submitTriggerRef,
  jumpToQuestionRef,
  collapseQuestionsOnSubmit = false,
  onPracticeLogged,
  onStatsChanged,
  onSessionSubmitted,
  onBackToSetup,
  onClose,
}: QuizPanelProps) {
  const zh = lang === "zh-Hant";
  const { showToast } = useToast();
  const paceTargets = usePaceTargets();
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
  const [activeToolByIdx, setActiveToolByIdx] = useState<Record<number, "explain" | "remediate" | null>>({});
  const [gradeDrawerByIdx, setGradeDrawerByIdx] = useState<Record<number, boolean>>({});
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [llmAvailable, setLlmAvailable] = useState<boolean>(true);

  const [pendingOutcomes, setPendingOutcomes] = useState<Record<number, { is_correct: boolean }>>({});
  const [savedIndices, setSavedIndices] = useState<Record<number, boolean>>({});
  const savedIdxRef = useRef<Set<number>>(new Set());
  const savingIdxRef = useRef<Set<number>>(new Set());
  const preAttemptScoreRef = useRef<Record<number, number>>({});
  const [blankOverridesByQid, setBlankOverridesByQid] = useState<Record<string, string[]>>({});
  const [acceptingBlankIdx, setAcceptingBlankIdx] = useState<number | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const questionRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [highlightedIdx, setHighlightedIdx] = useState<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const [submittingSession, setSubmittingSession] = useState(false);
  const [sessionSubmitted, setSessionSubmitted] = useState(false);
  const [reviewExpanded, setReviewExpanded] = useState(false);
  const [localTimeLimitMinutes, setLocalTimeLimitMinutes] = useState<number | null>(
    timeLimitMinutes ?? null,
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const timeUpNotifiedRef = useRef(false);
  const submitHandlerRef = useRef<() => void>(() => {});
  const [loggingPractice, setLoggingPractice] = useState(false);
  const [practiceLogged, setPracticeLogged] = useState(false);

  const displayedQuestions = initialQuestions ?? sessionQuestions;
  const effectiveTimeLimitMinutes =
    timeLimitMinutes !== undefined ? timeLimitMinutes : localTimeLimitMinutes;
  const timeLimitSeconds = effectiveTimeLimitMinutes ? effectiveTimeLimitMinutes * 60 : null;
  const answeredCount = Object.keys(pendingOutcomes).length;
  const totalCount = displayedQuestions.length;

  const hudQuestions = useMemo<QuizProgressItem[]>(
    () =>
      displayedQuestions.map((_, idx) => {
        const outcome = pendingOutcomes[idx];
        return {
          index: idx,
          status: outcome ? (outcome.is_correct ? "correct" : "wrong") : "unanswered",
        };
      }),
    [displayedQuestions, pendingOutcomes],
  );

  const jumpToQuestion = useCallback((index: number) => {
    const target = questionRefs.current[index];
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    setHighlightedIdx(index);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedIdx((prev) => (prev === index ? null : prev));
      highlightTimerRef.current = null;
    }, 1200);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (stage !== "quiz" || sessionSubmitted || timerPaused || totalCount === 0) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [stage, sessionSubmitted, timerPaused, totalCount]);

  useEffect(() => {
    if (
      timeLimitSeconds !== null &&
      elapsedSeconds >= timeLimitSeconds &&
      !sessionSubmitted &&
      !timeUpNotifiedRef.current
    ) {
      timeUpNotifiedRef.current = true;
      showToast(
        zh
          ? "測驗限時已到，可點擊「完成本次測驗」結算"
          : "Time's up! Click Finish Session when ready.",
        "error",
      );
    }
  }, [timeLimitSeconds, elapsedSeconds, sessionSubmitted, showToast, zh]);

  useEffect(() => {
    onHudStateChange?.({
      answeredCount,
      totalCount,
      questions: hudQuestions,
      elapsedSeconds,
      timeLimitSeconds,
      submittingSession,
      sessionSubmitted,
    });
  }, [
    onHudStateChange,
    answeredCount,
    totalCount,
    hudQuestions,
    elapsedSeconds,
    timeLimitSeconds,
    submittingSession,
    sessionSubmitted,
  ]);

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
      const url =
        isInterleaved || note.id <= 0
          ? "/api/questions/mastery"
          : `/api/questions/mastery?note_id=${note.id}`;
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.mastery) {
        setMasteryMap(data.mastery as Record<string, QuestionMasteryItem>);
      }
    } catch {
      // non-fatal
    }
  }, [isInterleaved, note.id]);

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
    setActiveToolByIdx({});
    setGradeDrawerByIdx({});
    setPendingOutcomes({});
    setSavedIndices({});
    savedIdxRef.current.clear();
    savingIdxRef.current.clear();
    preAttemptScoreRef.current = {};
    setBlankOverridesByQid({});
    setAcceptingBlankIdx(null);
    setSessionSubmitted(false);
    setReviewExpanded(false);
    setElapsedSeconds(0);
    timeUpNotifiedRef.current = false;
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

  const resolveQuestionNoteId = (q: QuizQuestion): number | null => {
    if (typeof q.owner_note_id === "number" && q.owner_note_id > 0) {
      return q.owner_note_id;
    }
    return isInterleaved || note.id <= 0 ? null : note.id;
  };

  const buildAttemptPayload = (
    idx: number,
    q: QuizQuestion,
    isCorrect: boolean,
    masteryRating?: number,
  ) => {
    const resolvedNoteId = resolveQuestionNoteId(q);
    const qid = q.id || `temp_${resolvedNoteId ?? 0}_${idx}`;
    return {
      note_id: resolvedNoteId,
      question_id: qid,
      difficulty_stars:
        typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5
          ? Math.round(q.difficulty)
          : null,
      is_correct: isCorrect,
      ...(typeof masteryRating === "number" ? { mastery_rating: masteryRating } : {}),
      mode,
    };
  };

  const recordAttempt = async (
    idx: number,
    q: QuizQuestion,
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

    if (savedIdxRef.current.has(idx) || savingIdxRef.current.has(idx)) return;
    savingIdxRef.current.add(idx);
    const payload = buildAttemptPayload(idx, q, resolvedCorrect, opts.mastery_rating);
    if (preAttemptScoreRef.current[idx] === undefined) {
      preAttemptScoreRef.current[idx] = masteryMap[payload.question_id]?.mastery_score ?? 0;
    }

    try {
      const res = await fetch("/api/questions/attempt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || "Failed to save question attempt");
      }
      const data = await res.json();
      savedIdxRef.current.add(idx);
      setSavedIndices((prev) => ({ ...prev, [idx]: true }));
      setMasteryMap((prev) => ({
        ...prev,
        [payload.question_id]: {
          mastery_score: Number(data.mastery_score ?? 0),
          attempts: Number(data.attempts ?? 1),
          correct_count: Number(data.correct_count ?? (resolvedCorrect ? 1 : 0)),
          last_practiced_at: data.last_practiced_at ?? null,
          next_review_date: data.next_review_date ?? null,
        },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      savingIdxRef.current.delete(idx);
    }
  };

  const handleAcceptBlankAlias = async (idx: number, q: QuizQuestion) => {
    if (!q.id || acceptingBlankIdx !== null) return;
    const userBlanks = fibDrafts[idx] || [];
    if (!userBlanks.some((v) => v.trim())) return;

    setAcceptingBlankIdx(idx);
    setError(null);
    try {
      const res = await fetch(
        `/api/questions/${encodeURIComponent(q.id)}/blanks/accept`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_blanks: userBlanks,
            previous_mastery_score: preAttemptScoreRef.current[idx],
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || "Failed to accept answer");
      }

      const nextBlanks = (data.question?.blanks as string[] | undefined) ?? q.blanks ?? [];
      setPendingOutcomes((prev) => ({ ...prev, [idx]: { is_correct: true } }));
      savedIdxRef.current.add(idx);
      setSavedIndices((prev) => ({ ...prev, [idx]: true }));
      if (data.mastery && q.id) {
        setMasteryMap((prev) => ({
          ...prev,
          [q.id!]: data.mastery as QuestionMasteryItem,
        }));
      }
      if (q.id && nextBlanks.length > 0) {
        setBlankOverridesByQid((prev) => ({ ...prev, [q.id!]: nextBlanks }));
        const patchList = (list: QuizQuestion[]) =>
          list.map((item) => (item.id === q.id ? { ...item, blanks: nextBlanks } : item));
        setQuestions(patchList);
        setSessionQuestions(patchList);
      }
      const addedCount = Array.isArray(data.added_aliases) ? data.added_aliases.length : 0;
      showToast(
        addedCount > 0
          ? zh
            ? "已改判答對，並將此寫法加入可接受答案"
            : "Marked correct and saved as an accepted answer"
          : zh
            ? "已改判為答對"
            : "Marked as correct",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      showToast(msg, "error");
    } finally {
      setAcceptingBlankIdx(null);
    }
  };

  const handleRequestLeave = (target: "close" | "setup") => {
    if (stage === "quiz" && Object.keys(pendingOutcomes).length > 0 && !sessionSubmitted) {
      void onStatsChanged?.();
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
    const answeredQuestions = entries
      .map(([rawIdx]) => displayedQuestions[Number(rawIdx)])
      .filter((item): item is QuizQuestion => Boolean(item));
    const sm2Suggestion = computeSuggestedSm2Rating({
      correctCount,
      answeredQuestions,
      allQuestions: displayedQuestions,
      elapsedSeconds,
      timeLimitSeconds,
      paceTargets,
    });
    const accuracyPct = sm2Suggestion.accuracyPct;
    const suggestedRating = sm2Suggestion.rating;

    try {
      // Only flush items not already saved per-question (e.g. after a transient error) to avoid double-counting.
      const unsavedEntries = entries.filter(([rawIdx]) => !savedIdxRef.current.has(Number(rawIdx)));
      if (unsavedEntries.length > 0) {
        const items = unsavedEntries.map(([rawIdx, outcome]) => {
          const idx = Number(rawIdx);
          const q = displayedQuestions[idx];
          return buildAttemptPayload(idx, q, outcome.is_correct);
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
        for (const [rawIdx] of unsavedEntries) {
          const idx = Number(rawIdx);
          savedIdxRef.current.add(idx);
        }
        setSavedIndices((prev) => {
          const next = { ...prev };
          for (const [rawIdx] of unsavedEntries) next[Number(rawIdx)] = true;
          return next;
        });
        if (data && data.mastery) {
          setMasteryMap((prev) => ({
            ...prev,
            ...(data.mastery as Record<string, QuestionMasteryItem>),
          }));
        }
      }
      setSessionSubmitted(true);
      window.requestAnimationFrame(() => {
        summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      onSessionSubmitted?.({
        answered: answeredCount,
        correct: correctCount,
        wrong: wrongCount,
        total: totalCount,
        accuracyPct,
        suggestedRating,
        elapsedSeconds,
      });
      await onStatsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingSession(false);
    }
  };

  useEffect(() => {
    submitHandlerRef.current = () => {
      void handleSubmitSession();
    };
  });

  useEffect(() => {
    if (!submitTriggerRef) return;
    submitTriggerRef.current = () => submitHandlerRef.current();
    return () => {
      submitTriggerRef.current = null;
    };
  }, [submitTriggerRef]);

  useEffect(() => {
    if (!jumpToQuestionRef) return;
    jumpToQuestionRef.current = jumpToQuestion;
    return () => {
      jumpToQuestionRef.current = null;
    };
  }, [jumpToQuestionRef, jumpToQuestion]);

  const handleGradeEssay = async (idx: number, q: QuizQuestion) => {
    const answerText = (essayDrafts[idx] || "").trim();
    if (!answerText) return;
    setGradingIdx(idx);
    setError(null);
    const resolvedNoteId = resolveQuestionNoteId(q);
    const resolvedTitle =
      q.owner_note_title ||
      q.former_note_title ||
      q.category ||
      (note.id > 0 ? note.title : zh ? "獨立題目" : "Standalone Question");
    const resolvedContent =
      resolvedNoteId !== null && resolvedNoteId === note.id ? note.content : "";
    const { reference_answer, reference_points } = resolveFreeTextReference(q);
    try {
      const res = await fetch("/api/quiz/grade-essay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: resolvedNoteId,
          title: resolvedTitle,
          content: resolvedContent,
          prompt: q.prompt,
          user_answer: answerText,
          reference_answer,
          reference_points,
          language: lang,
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
          initialQuestions={questions}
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
          onStart={(picked, opts) => {
            setSessionQuestions(picked);
            setLocalTimeLimitMinutes(opts?.timeLimitMinutes ?? null);
            resetSessionInteractions();
            setStage("quiz");
          }}
        />
      )}

      {/* UNIFIED STAGE B: ACTIVE QUIZ QUESTIONS */}
      {stage === "quiz" && displayedQuestions.length > 0 && (
        <div className="space-y-4">
          {!externalHud && !sessionSubmitted && (() => {
            const progressPct =
              totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;
            const remaining =
              timeLimitSeconds !== null ? timeLimitSeconds - elapsedSeconds : null;
            const isOvertime = remaining !== null && remaining <= 0;
            const isWarning = remaining !== null && remaining > 0 && remaining <= 60;
            const timerLabel =
              remaining !== null
                ? isOvertime
                  ? `${zh ? "超時" : "Over"} +${formatQuizDuration(-remaining)}`
                  : formatQuizDuration(remaining)
                : formatQuizDuration(elapsedSeconds);
            return (
              <div className="sticky top-0 z-20 -mx-1 rounded-xl border border-zinc-200/90 bg-white/95 backdrop-blur-md shadow-[0_6px_20px_-12px_rgba(15,23,42,0.14)]">
                <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {!initialQuestions ? (
                      <button
                        type="button"
                        onClick={() => handleRequestLeave("setup")}
                        className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
                      >
                        ← {zh ? "返回題目設定" : "Back to Setup"}
                      </button>
                    ) : (
                      <span className="text-xs font-mono text-zinc-400">
                        {zh ? `共 ${totalCount} 題` : `${totalCount} qs`}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono text-xs">
                    <QuizProgressNav
                      variant="inline"
                      answeredCount={answeredCount}
                      totalCount={totalCount}
                      items={hudQuestions}
                      onJump={jumpToQuestion}
                      lang={lang}
                    />
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium ${
                        isOvertime
                          ? "border-rose-300 bg-rose-50 text-rose-700"
                          : isWarning
                            ? "border-amber-300 bg-amber-50 text-amber-800"
                            : "border-zinc-200 bg-white text-zinc-700"
                      }`}
                      title={
                        timeLimitSeconds !== null
                          ? zh
                            ? "剩餘時間"
                            : "Time remaining"
                          : zh
                            ? "已作答時間"
                            : "Elapsed time"
                      }
                    >
                      <Clock size={11} />
                      <span>{timerLabel}</span>
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={answeredCount === 0 || submittingSession}
                    onClick={() => void handleSubmitSession()}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
                  >
                    {submittingSession ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={13} />
                    )}
                    <span>{zh ? "完成本次測驗" : "Finish Session"}</span>
                  </button>
                </div>
                <div className="h-0.5 w-full bg-zinc-100 rounded-b-xl overflow-hidden">
                  <div
                    className="h-full bg-zinc-950 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            );
          })()}

          {/* Session Result Summary (pinned above question list after Finish Session) */}
          {sessionSubmitted && (() => {
            const entries = Object.entries(pendingOutcomes);
            const correctCount = entries.filter(([, v]) => v.is_correct).length;
            const wrongCount = entries.filter(([, v]) => !v.is_correct).length;
            const unansweredCount = Math.max(0, totalCount - answeredCount);
            const answeredQuestions = entries
              .map(([rawIdx]) => displayedQuestions[Number(rawIdx)])
              .filter((item): item is QuizQuestion => Boolean(item));
            const sm2Suggestion = computeSuggestedSm2Rating({
              correctCount,
              answeredQuestions,
              allQuestions: displayedQuestions,
              elapsedSeconds,
              timeLimitSeconds,
            });
            const accuracyPct = sm2Suggestion.accuracyPct;
            const accuracyDenominator = sm2Suggestion.accuracyDenominator;
            const suggestedRating = sm2Suggestion.rating;
            const timingNote = sm2Suggestion.countsUnansweredAsWrong
              ? zh
                ? "限時未答計分"
                : "Timed: skipped counted"
              : sm2Suggestion.isTightLimit
                ? zh
                  ? "限時較緊 · 依已作答計分"
                  : "Tight limit · answered only"
                : null;
            const paceTag =
              sm2Suggestion.pacePenalty > 0
                ? sm2Suggestion.paceTier === "overtime"
                  ? zh
                    ? `超時 -${sm2Suggestion.pacePenalty}`
                    : `Overtime -${sm2Suggestion.pacePenalty}`
                  : zh
                    ? `節奏偏慢 -${sm2Suggestion.pacePenalty}`
                    : `Slow -${sm2Suggestion.pacePenalty}`
                : sm2Suggestion.paceTier === "fast" && sm2Suggestion.avgSecondsPerQuestion > 0
                  ? zh
                    ? "流暢"
                    : "Fluent"
                  : null;

            if (reviewExpanded || !collapseQuestionsOnSubmit) {
              return (
                <div
                  ref={summaryRef}
                  className={`sticky ${
                    externalHud ? "top-[57px] z-10" : "top-0 z-20"
                  } -mx-1 rounded-xl border border-zinc-200/90 bg-white/95 backdrop-blur-md shadow-[0_6px_20px_-12px_rgba(15,23,42,0.14)] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2`}
                >
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                    <span
                      className="px-2 py-0.5 rounded-md bg-zinc-950 text-white font-semibold"
                      title={timingNote ?? undefined}
                    >
                      {accuracyPct}% ({correctCount}/{accuracyDenominator})
                    </span>
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-200 bg-white text-zinc-700"
                      title={
                        sm2Suggestion.avgSecondsPerQuestion > 0
                          ? zh
                            ? `總計 ${formatQuizDuration(elapsedSeconds)} · 平均每題 ${sm2Suggestion.avgSecondsPerQuestion} 秒`
                            : `Total ${formatQuizDuration(elapsedSeconds)} · Avg ${sm2Suggestion.avgSecondsPerQuestion}s/q`
                          : undefined
                      }
                    >
                      <Clock size={11} />
                      <span>
                        {formatQuizDuration(elapsedSeconds)}
                        {sm2Suggestion.avgSecondsPerQuestion > 0
                          ? ` · ${sm2Suggestion.avgSecondsPerQuestion}s/${zh ? "題" : "q"}`
                          : ""}
                      </span>
                    </span>
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-200 bg-white text-zinc-800"
                      title={
                        zh
                          ? `依正確率 ${accuracyPct}%（基準 ${sm2Suggestion.baseRating}/5）與平均每題 ${sm2Suggestion.avgSecondsPerQuestion} 秒綜合評估`
                          : `Based on ${accuracyPct}% accuracy (base ${sm2Suggestion.baseRating}/5) and ${sm2Suggestion.avgSecondsPerQuestion}s/q pace`
                      }
                    >
                      <span>{`SM-2: ${suggestedRating}/5`}</span>
                      {paceTag && (
                        <span
                          className={`px-1 py-0.5 rounded text-[10px] font-sans font-medium leading-none ${
                            sm2Suggestion.pacePenalty > 0
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {paceTag}
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <QuizProgressNav
                      variant="inline"
                      answeredCount={answeredCount}
                      totalCount={totalCount}
                      items={hudQuestions}
                      onJump={jumpToQuestion}
                      lang={lang}
                    />
                    {collapseQuestionsOnSubmit && (
                      <button
                        type="button"
                        onClick={() => setReviewExpanded(false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-700 cursor-pointer transition-colors"
                      >
                        <ChevronUp size={13} />
                        <span>{zh ? "收合作答與解析" : "Hide Review"}</span>
                      </button>
                    )}
                    {((isStandalone && !initialQuestions) || isInterleaved) && (
                      <button
                        type="button"
                        disabled={loggingPractice || practiceLogged}
                        onClick={() => void handleLogPractice()}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                          practiceLogged
                            ? "bg-zinc-100 text-zinc-700 border border-zinc-300 cursor-default"
                            : "bg-zinc-950 hover:bg-zinc-800 text-white cursor-pointer"
                        }`}
                      >
                        {loggingPractice ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <CheckCircle2 size={12} />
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
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div
                ref={summaryRef}
                className="mentorion-view-enter rounded-2xl border border-zinc-900 bg-zinc-50 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold font-display text-zinc-950">
                      {zh ? "本次測驗結果總結" : "Session Result Summary"}
                    </h4>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {zh
                        ? `答對 ${correctCount} 題 · 答錯 ${wrongCount} 題 · 未作答 ${unansweredCount} 題`
                        : `${correctCount} correct · ${wrongCount} wrong · ${unansweredCount} skipped`}
                      {timingNote ? ` · ${timingNote}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-zinc-950 text-white font-semibold">
                      {accuracyPct}% ({correctCount}/{accuracyDenominator})
                    </span>
                    <span
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-zinc-700"
                      title={
                        sm2Suggestion.avgSecondsPerQuestion > 0
                          ? zh
                            ? `總計 ${formatQuizDuration(elapsedSeconds)} · 平均每題 ${sm2Suggestion.avgSecondsPerQuestion} 秒`
                            : `Total ${formatQuizDuration(elapsedSeconds)} · Avg ${sm2Suggestion.avgSecondsPerQuestion}s/q`
                          : undefined
                      }
                    >
                      <Clock size={11} />
                      <span>
                        {formatQuizDuration(elapsedSeconds)}
                        {sm2Suggestion.avgSecondsPerQuestion > 0
                          ? ` · ${sm2Suggestion.avgSecondsPerQuestion}s/${zh ? "題" : "q"}`
                          : ""}
                      </span>
                    </span>
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-zinc-800"
                      title={
                        zh
                          ? `依正確率 ${accuracyPct}%（基準 ${sm2Suggestion.baseRating}/5）與平均每題 ${sm2Suggestion.avgSecondsPerQuestion} 秒綜合評估`
                          : `Based on ${accuracyPct}% accuracy (base ${sm2Suggestion.baseRating}/5) and ${sm2Suggestion.avgSecondsPerQuestion}s/q pace`
                      }
                    >
                      <span>
                        {zh ? `建議 SM-2: ${suggestedRating}/5` : `Suggested: ${suggestedRating}/5`}
                      </span>
                      {paceTag && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-medium ${
                            sm2Suggestion.pacePenalty > 0
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {paceTag}
                        </span>
                      )}
                    </span>
                  </div>
                </div>

                {/* Question mastery dot strip (click any pill to expand & jump to question below) */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {displayedQuestions.map((dq, qIdx) => {
                    const dqId = dq.id || `temp_${resolveQuestionNoteId(dq) ?? 0}_${qIdx}`;
                    const dqMeta = getMasteryDotMeta(masteryMap[dqId]?.mastery_score, zh);
                    return (
                      <button
                        key={dqId}
                        type="button"
                        onClick={() => {
                          setReviewExpanded(true);
                          window.requestAnimationFrame(() => {
                            jumpToQuestion(qIdx);
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 hover:bg-zinc-50 text-[11px] font-mono text-zinc-700 cursor-pointer transition-colors"
                        title={
                          zh
                            ? `Q${qIdx + 1}: ${dqMeta.label}（點擊跳到該題檢視）`
                            : `Q${qIdx + 1}: ${dqMeta.label} (click to jump)`
                        }
                      >
                        <span className={`w-2 h-2 rounded-full ${dqMeta.dotClass}`} />
                        <span>Q{qIdx + 1}</span>
                      </button>
                    );
                  })}
                </div>

                {collapseQuestionsOnSubmit && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setReviewExpanded((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-700 cursor-pointer transition-colors"
                    >
                      {reviewExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      <span>
                        {reviewExpanded
                          ? zh
                            ? "收合作答與解析"
                            : "Hide Questions & Review"
                          : zh
                            ? `展開作答與解析 (${totalCount} 題)`
                            : `Review Answers & Explanations (${totalCount})`}
                      </span>
                    </button>
                  </div>
                )}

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
                      ? `已依本次作答正確率（${accuracyPct}%${timingNote ? `，${timingNote}` : ""}）與平均作答節奏（${sm2Suggestion.avgSecondsPerQuestion} 秒/題）自動帶入下方 SM-2 建議評分（${suggestedRating} / 5），可直接微調並完成本次複習。`
                      : `Suggested SM-2 rating (${suggestedRating} / 5) from ${accuracyPct}% accuracy${timingNote ? ` (${timingNote})` : ""} and ${sm2Suggestion.avgSecondsPerQuestion}s/q pace has been pre-filled below.`}
                  </p>
                )}
              </div>
            );
          })()}

          {(!sessionSubmitted || !collapseQuestionsOnSubmit || reviewExpanded) &&
            displayedQuestions.map((q, idx) => {
            const chosen = selectedAnswers[idx];
            const isRevealed = !!revealed[idx];
            const isEssay = q.type === "short_essay" || q.type === "essay";
            const isFreeText =
              q.type === "short_answer" || q.type === "open" || isEssay;
            const grade = essayGrades[idx];
            const qid = q.id || `temp_${resolveQuestionNoteId(q) ?? 0}_${idx}`;
            const qMastery = masteryMap[qid];
            const pendingOutcome = pendingOutcomes[idx];
            const displayScore =
              pendingOutcome && !savedIndices[idx] && !sessionSubmitted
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
                ref={(el) => {
                  questionRefs.current[idx] = el;
                }}
                className={`rounded-xl border p-5 space-y-4 scroll-mt-28 transition-all ${
                  highlightedIdx === idx
                    ? "border-zinc-400 bg-white ring-2 ring-zinc-900/20"
                    : "border-zinc-200 bg-zinc-50/70"
                }`}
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
                    {(() => {
                      const linkedTitles = q.linked_note_titles ?? [];
                      if (linkedTitles.length > 1) {
                        return (
                          <span
                            title={linkedTitles.join(" · ")}
                            className="ml-1 px-2 py-0.5 rounded bg-zinc-950 text-white font-sans font-medium max-w-[200px] truncate"
                          >
                            {linkedTitles[0]} +{linkedTitles.length - 1}
                          </span>
                        );
                      }
                      if (q.owner_note_title) {
                        return (
                          <span className="ml-1 px-2 py-0.5 rounded bg-zinc-950 text-white font-sans font-medium max-w-[180px] truncate">
                            {q.owner_note_title}
                          </span>
                        );
                      }
                      if (isInterleaved || !q.owner_note_id) {
                        return (
                          <span className="ml-1 px-2 py-0.5 rounded border border-zinc-300 bg-white text-zinc-700 font-sans font-medium max-w-[180px] truncate">
                            {zh ? "獨立題目" : "Standalone"}
                            {q.category ? ` · ${q.category}` : ""}
                          </span>
                        );
                      }
                      return null;
                    })()}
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
                      const optionClasses = `w-full flex items-center justify-between px-4 py-3 rounded-xl border text-left text-[14px] transition-colors ${
                        isRevealed ? "select-text cursor-text" : "cursor-pointer"
                      } ${
                        isRevealed && isCorrect
                          ? RESULT_CORRECT
                          : isPicked && isRevealed && !isCorrect
                            ? RESULT_WRONG
                            : isRevealed
                              ? "bg-white border-zinc-200 text-zinc-500"
                              : "bg-white border-zinc-200 hover:border-zinc-400 text-zinc-800"
                      }`;
                      const inner = (
                        <>
                          <MathText text={opt} />
                          {isRevealed && isCorrect && <Check size={15} className="shrink-0" />}
                          {isRevealed && isPicked && !isCorrect && <X size={15} className="shrink-0" />}
                        </>
                      );
                      if (isRevealed) {
                        return (
                          <div key={opt} className={optionClasses}>
                            {inner}
                          </div>
                        );
                      }
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setSelectedAnswers((prev) => ({ ...prev, [idx]: opt }));
                            setRevealed((prev) => ({ ...prev, [idx]: true }));
                            void recordAttempt(idx, q, { is_correct: isCorrect });
                          }}
                          className={optionClasses}
                        >
                          {inner}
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
                      const optionClasses = `w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left text-[14px] transition-colors ${
                        isRevealed ? "select-text cursor-text" : "cursor-pointer"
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
                      }`;
                      const inner = (
                        <>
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
                            <span className="text-[11px] font-mono shrink-0">{zh ? "漏選" : "missed"}</span>
                          )}
                        </>
                      );
                      if (isRevealed) {
                        return (
                          <div key={opt} className={optionClasses}>
                            {inner}
                          </div>
                        );
                      }
                      return (
                        <button
                          key={opt}
                          type="button"
                          role="checkbox"
                          aria-checked={picked}
                          onClick={() => {
                            setMultiDrafts((prev) => {
                              const cur = prev[idx] || [];
                              return {
                                ...prev,
                                [idx]: cur.includes(opt) ? cur.filter((o) => o !== opt) : [...cur, opt],
                              };
                            });
                          }}
                          className={optionClasses}
                        >
                          {inner}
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

                {q.type === "fill_in_blank" && (() => {
                  const effectiveBlanks = (q.id && blankOverridesByQid[q.id]) || q.blanks || [];
                  if (effectiveBlanks.length === 0) return null;
                  const canAcceptAlias =
                    isRevealed &&
                    pendingOutcomes[idx]?.is_correct === false &&
                    Boolean(q.id) &&
                    (fibDrafts[idx] || []).some((v) => v.trim());

                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {effectiveBlanks.map((expected, bIdx) => {
                          const val = (fibDrafts[idx] || [])[bIdx] || "";
                          const isCorrect = isRevealed && isFillInBlankCorrect(val, expected);
                          const variants = splitBlankVariants(expected);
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
                              {isRevealed && !isCorrect && variants.length > 0 && (
                                <div className="text-xs font-mono text-zinc-600 flex flex-wrap items-center gap-1">
                                  <span>→</span>
                                  <strong className="text-emerald-800">
                                    <MathText text={variants[0]} />
                                  </strong>
                                  {variants.slice(1).map((alias, aIdx) => (
                                    <span key={`${alias}-${aIdx}`} className="text-zinc-400">
                                      / <MathText text={alias} />
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {!isRevealed ? (
                        <button
                          type="button"
                          onClick={() => {
                            setRevealed((prev) => ({ ...prev, [idx]: true }));
                            const allRight = effectiveBlanks.every((expected, bi) =>
                              isFillInBlankCorrect((fibDrafts[idx] || [])[bi] || "", expected),
                            );
                            void recordAttempt(idx, q, { is_correct: allRight });
                          }}
                          className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
                        >
                          {zh ? "檢查答案" : "Check"}
                        </button>
                      ) : canAcceptAlias ? (
                        <button
                          type="button"
                          disabled={acceptingBlankIdx === idx}
                          onClick={() => void handleAcceptBlankAlias(idx, q)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:border-zinc-900 text-zinc-700 hover:text-zinc-950 disabled:opacity-40 text-xs font-medium cursor-pointer transition-colors"
                        >
                          {acceptingBlankIdx === idx ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Check size={12} />
                          )}
                          <span>
                            {zh ? "算我答對並加入答案" : "Accept & Save Alias"}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  );
                })()}

                {q.type === "true_false" && (
                  <div className="flex gap-3">
                    {(["true", "false"] as const).map((val) => {
                      const isCorrect = String(q.answer) === val;
                      const isPicked = chosen === val;
                      const optionClasses = `px-5 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                        isRevealed ? "select-text cursor-text" : "cursor-pointer"
                      } ${
                        isRevealed && isCorrect
                          ? RESULT_CORRECT
                          : isPicked && isRevealed && !isCorrect
                            ? RESULT_WRONG
                            : isRevealed
                              ? "bg-white border-zinc-200 text-zinc-500"
                              : "bg-white border-zinc-200 hover:border-zinc-400 text-zinc-800"
                      }`;
                      const label = val === "true" ? (zh ? "正確" : "True") : zh ? "錯誤" : "False";
                      if (isRevealed) {
                        return (
                          <div key={val} className={optionClasses}>
                            {label}
                          </div>
                        );
                      }
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => {
                            setSelectedAnswers((prev) => ({ ...prev, [idx]: val }));
                            setRevealed((prev) => ({ ...prev, [idx]: true }));
                            void recordAttempt(idx, q, { is_correct: isCorrect });
                          }}
                          className={optionClasses}
                        >
                          {label}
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
                      <button
                        type="button"
                        aria-expanded={Boolean(gradeDrawerByIdx[idx])}
                        onClick={() =>
                          setGradeDrawerByIdx((prev) => ({
                            ...prev,
                            [idx]: !prev[idx],
                          }))
                        }
                        className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
                          gradeDrawerByIdx[idx]
                            ? "bg-zinc-950 border-zinc-950 text-white"
                            : "bg-white border-zinc-300 hover:border-zinc-900 text-zinc-800"
                        }`}
                      >
                        <Sparkles size={13} />
                        <span>{zh ? "AI 評比" : "AI Grading"}</span>
                      </button>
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

                    <QuestionGradeDrawer
                      key={`grade-${q.id || idx}`}
                      open={Boolean(gradeDrawerByIdx[idx])}
                      onClose={() =>
                        setGradeDrawerByIdx((prev) => ({ ...prev, [idx]: false }))
                      }
                      note={note}
                      question={q}
                      userAnswer={essayDrafts[idx] || ""}
                      lang={lang}
                      llmAvailable={llmAvailable}
                      grading={gradingIdx === idx}
                      locked={freeTextLocked}
                      onGradeWithApi={() => handleGradeEssay(idx, q)}
                    />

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
                        <p className="text-zinc-800">
                          <MathText text={socraticByIdx[idx].summary} />
                        </p>
                        {socraticByIdx[idx].hint && (
                          <p className="text-xs text-zinc-600">
                            <strong className="text-zinc-900">{zh ? "提示：" : "Hint: "}</strong>
                            <MathText text={socraticByIdx[idx].hint} />
                          </p>
                        )}
                        {socraticByIdx[idx].followup_question && (
                          <p className="text-xs font-medium text-zinc-900 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2">
                            {zh ? "追問：" : "Follow-up: "}
                            <MathText text={socraticByIdx[idx].followup_question} />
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
                        <p className="text-zinc-700 leading-relaxed">
                          <MathText text={grade.summary_feedback} />
                        </p>
                        {grade.correct_points.length > 0 && (
                          <div>
                            <div className="text-xs font-semibold tracking-wide text-zinc-500 mb-1">
                              {zh ? "正確要點" : "Correct"}
                            </div>
                            <ul className="list-disc pl-5 space-y-0.5 text-zinc-700">
                              {grade.correct_points.map((pt, i) => (
                                <li key={i}><MathText text={pt} /></li>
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
                                <li key={i}><MathText text={pt} /></li>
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
                                <li key={i}><MathText text={pt} /></li>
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
                        <MathText text={String(q.answer)} />
                      </p>
                    )}
                    {q.reference_points && q.reference_points.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1">
                        {q.reference_points.map((pt, i) => (
                          <li key={i}><MathText text={pt} /></li>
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

                    {(() => {
                      const resolvedNoteId = resolveQuestionNoteId(q);
                      const canRemediate =
                        resolvedNoteId !== null &&
                        ((q.type === "mcq" && Boolean(chosen) && chosen !== String(q.answer)) ||
                          (q.type === "multi_select" &&
                            Boolean(chosen) &&
                            !isMultiSelectCorrect(multiDrafts[idx] || [], q.answers)) ||
                          (q.type === "true_false" && Boolean(chosen) && chosen !== String(q.answer)) ||
                          pendingOutcomes[idx]?.is_correct === false ||
                          Boolean(grade && grade.score <= 2));
                      const activeTool = activeToolByIdx[idx] ?? null;
                      const resolvedUserAnswer =
                        q.type === "fill_in_blank"
                          ? (fibDrafts[idx] || []).join(" / ")
                          : isFreeText
                            ? essayDrafts[idx] || ""
                            : chosen || "";
                      const toggleTool = (tool: "explain" | "remediate") =>
                        setActiveToolByIdx((prev) => ({
                          ...prev,
                          [idx]: prev[idx] === tool ? null : tool,
                        }));
                      const closeTool = () =>
                        setActiveToolByIdx((prev) => ({ ...prev, [idx]: null }));

                      return (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              aria-expanded={activeTool === "explain"}
                              onClick={() => toggleTool("explain")}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                                activeTool === "explain"
                                  ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                                  : "border-zinc-200/90 bg-white hover:border-zinc-400 text-zinc-700 hover:text-zinc-950"
                              }`}
                            >
                              <Sparkles size={12} />
                              <span>{zh ? "AI 深度解析" : "AI Explain"}</span>
                            </button>
                            {canRemediate && (
                              <button
                                type="button"
                                aria-expanded={activeTool === "remediate"}
                                onClick={() => toggleTool("remediate")}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                                  activeTool === "remediate"
                                    ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                                    : "border-zinc-200/90 bg-white hover:border-zinc-400 text-zinc-700 hover:text-zinc-950"
                                }`}
                              >
                                <Sparkles size={12} />
                                <span>{zh ? "AI 補強出題" : "Generate Follow-up"}</span>
                              </button>
                            )}
                          </div>

                          <QuestionExplainDrawer
                            key={q.id || `${idx}-${q.prompt.slice(0, 24)}`}
                            open={activeTool === "explain"}
                            onClose={closeTool}
                            note={note}
                            question={q}
                            lang={lang}
                            llmAvailable={llmAvailable}
                            userAnswer={resolvedUserAnswer}
                            isCorrect={pendingOutcomes[idx]?.is_correct ?? null}
                          />

                          {canRemediate && resolvedNoteId !== null && (
                            <QuestionRemediateDrawer
                              key={`rem-${q.id || idx}`}
                              open={activeTool === "remediate"}
                              onClose={closeTool}
                              noteId={resolvedNoteId}
                              missedPrompt={q.prompt}
                              userAnswer={resolvedUserAnswer}
                              gapNotes={grade ? grade.corrections.join("; ") : ""}
                              lang={lang}
                              llmAvailable={llmAvailable}
                              onAddedQuestions={(added) => {
                                setQuestions((prev) => [...prev, ...added]);
                                setSessionQuestions((prev) => [...prev, ...added]);
                              }}
                            />
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
