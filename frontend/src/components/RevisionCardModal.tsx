import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CheckCircle2,
  Clock,
  Loader2,
    Minus,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { Note, QuestionMasteryItem, Task } from "../types";
import type { MentorionLang } from "../i18n";
import { formatQuizDuration, toLocalDateStr } from "../utils/date";
import { renderMentorionMarkdown } from "../utils/markdown";
import { REVIEW_GRADES, reviewGradeHint, reviewGradeLabel, type ReviewGrade } from "../utils/reviewGrades";
import { opensWithTitle } from "../utils/noteTitle";
import { getMasteryDotMeta } from "../utils/questionMeta";
import {
  QuizPanel,
  type QuizHudState,
  type QuizQuestion,
} from "./QuizPanel";
import { QuizProgressNav } from "./QuizProgressNav";
import { NoteKindLabel } from "./NoteKindLabel";
import { NoteProse } from "./NoteProse";
import { QuizSetupPanel } from "./QuizSetupPanel";
import { LeaveQuizDialog } from "./LeaveQuizDialog";
import { QuestionBankManagerModal } from "./QuestionBankManagerModal";
import { CustomDatePicker } from "./CustomDatePicker";
import { FullscreenButton } from "./FullscreenButton";
import { PhoneSheet, SheetAction } from "./PhoneSheet";
import { QuickNotesButton } from "./QuickNotesButton";
import { PhoneTopBar } from "./PhoneTopBar";
import { ModalShell } from "./ModalShell";
import { useQuizLayout } from "../hooks/useQuizLayout";
import { useActionNotify } from "../hooks/useActionNotify";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { tagLabel, tagText, UNTAGGED_KEY } from "../utils/tags";

interface RevisionCardModalProps {
  task: Task;
  note: Note;
  allTasks: Task[];
  lang: MentorionLang;
  anchorOption: "A" | "B";
  initialMode?: "note" | "setup";
  onAnchorOptionChange: (opt: "A" | "B") => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  /** Move this pending task to another day (past dates allowed). Returns an error message or null. */
  onRescheduleTask?: (taskId: number, isoDate: string) => Promise<string | null>;
}

export function RevisionCardModal({
  task,
  note,
  allTasks,
  lang,
  anchorOption,
  initialMode = "note",
  onAnchorOptionChange,
  onClose,
  onRefresh,
  onRescheduleTask,
}: RevisionCardModalProps) {
  const zh = lang === "zh-Hant";
  const { notifySuccess, notifyError } = useActionNotify();
  const [mode, setMode] = useState<"note" | "setup" | "quiz">(initialMode);
  const { phone, fullscreen, split, setFullscreen, setSplit } = useQuizLayout();
  const [moreOpen, setMoreOpen] = useState(false);
  const [scheduleMode, setScheduleMode] = useState<"grade" | "custom">("grade");
  const [customDays, setCustomDays] = useState<number>(7);
  const [rating, setRating] = useState<ReviewGrade>(3);
  const masteryMeta = getMasteryDotMeta(task.mastery_level ?? note.mastery_level ?? 0, lang);
  const [submitting, setSubmitting] = useState(false);

  // Owned questions & mastery loaded for this note
  const [allQuestions, setAllQuestions] = useState<QuizQuestion[]>([]);
  const [masteryMap, setMasteryMap] = useState<Record<string, QuestionMasteryItem>>({});
  const [loadingQs, setLoadingQs] = useState(true);
  const showLoadingQs = useDelayedLoading(loadingQs);
  const [activeQuizSlice, setActiveQuizSlice] = useState<QuizQuestion[]>([]);
  const [quizTimeLimitMinutes, setQuizTimeLimitMinutes] = useState<number | null>(null);
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [quizHud, setQuizHud] = useState<QuizHudState | null>(null);
  const quizSubmitRef = useRef<(() => void) | null>(null);
  const quizJumpRef = useRef<((index: number) => void) | null>(null);

  // Custom Monochrome Delete Scope Modal (replaces native browser confirm)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingScope, setDeletingScope] = useState<string | null>(null);
  const [questionManagerOpen, setQuestionManagerOpen] = useState(false);
  const [bankRefreshKey, setBankRefreshKey] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingDate, setSavingDate] = useState(false);

  const handleDateChange = async (isoDate: string) => {
    if (!onRescheduleTask || !isoDate || isoDate === task.scheduled_date || savingDate) return;
    setSavingDate(true);
    const err = await onRescheduleTask(task.id, isoDate);
    setSavingDate(false);
    setErrorMsg(err);
    if (err) {
      notifyError(err);
    } else {
      notifySuccess(zh ? `已將排程調整至 ${isoDate}` : `Rescheduled to ${isoDate}`);
    }
  };

  useEffect(() => {
    setMode(initialMode);
  }, [task.id, initialMode]);

  // Note, setup and quiz share one scrolling window; each keeps its own position.
  const cardRef = useRef<HTMLDivElement>(null);
  const scrollByMode = useRef<Record<string, number>>({});
  useLayoutEffect(() => {
    const scroller = cardRef.current?.closest('[role="dialog"]');
    if (!scroller) return;
    scroller.scrollTop = scrollByMode.current[mode] ?? 0;
    const remember = () => {
      scrollByMode.current[mode] = scroller.scrollTop;
    };
    scroller.addEventListener("scroll", remember);
    return () => scroller.removeEventListener("scroll", remember);
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    setLoadingQs(true);
    Promise.all([
      fetch("/api/quiz/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          title: note.title,
          content: note.content,
          generate_if_empty: false,
        }),
      }).then((res) => (res.ok ? res.json() : { questions: [] })),
      fetch(`/api/questions/mastery?note_id=${note.id}`)
        .then((res) => (res.ok ? res.json() : { mastery: {} }))
        .catch(() => ({ mastery: {} })),
    ])
      .then(([quizData, masteryData]) => {
        if (cancelled) return;
        const qs = (quizData.questions || []) as QuizQuestion[];
        setAllQuestions(qs);
        setMasteryMap((masteryData.mastery || {}) as Record<string, QuestionMasteryItem>);
        if (initialMode === "setup" && qs.length === 0) {
          setMode("note");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAllQuestions([]);
          if (initialMode === "setup") setMode("note");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingQs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [note.id, note.title, note.content, initialMode, bankRefreshKey]);

  const renderedNoteHtml = useMemo(
    () => renderMentorionMarkdown(note.content || "", note.id),
    [note.content, note.id],
  );

  // Mark THIS task completed and schedule next review in +X days
  const handleQuickCompleteDays = async (days: number) => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating,
          nextIntervalDays: days,
          anchorOption,
          actualDate: toLocalDateStr(),
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.detail || `Failed (${res.status})`);
      }
      notifySuccess(zh ? `已完成，${days} 天後複習` : `Completed (+${days}d)`);
      onClose();
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      notifyError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Mark THIS task completed with a four-level grade; the backend schedules the next review
  const handleCompleteWithGrade = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating,
          anchorOption,
          actualDate: toLocalDateStr(),
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.detail || `Failed (${res.status})`);
      }
      notifySuccess(zh ? "已完成複習" : "Review completed");
      onClose();
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      notifyError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteWithScope = async (scope: "single" | "future" | "all") => {
    setDeletingScope(scope);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}?scope=${scope}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.detail || `Delete failed (${res.status})`);
      }
      notifySuccess(zh ? "已刪除排程" : "Schedule deleted");
      setDeleteDialogOpen(false);
      onClose();
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      notifyError(msg);
    } finally {
      setDeletingScope(null);
    }
  };

  const hasQuestions = allQuestions.length > 0;
  const expectedQuestionCount = hasQuestions
    ? allQuestions.length
    : loadingQs
      ? (note.question_ids?.length ?? 0)
      : 0;
  const expectedHasQuestions = expectedQuestionCount > 0;

  // Accurate per-series tracking metadata:
  // 1. Distinct completed tasks in this series (including archived/cleared history; each task counted once)
  const seriesTasks = useMemo(
    () => allTasks.filter((t) => t.note_id === task.note_id),
    [allTasks, task.note_id],
  );
  const seriesCompletedCount = useMemo(() => {
    if (typeof task.series_completed_count === "number") {
      return task.series_completed_count;
    }
    return seriesTasks.filter((t) => Boolean(t.is_completed)).length;
  }, [seriesTasks, task.series_completed_count]);

  // 2. Last reviewed date: "-" for New (initial) tasks; otherwise previous completed task's completion date (including cleared history)
  const lastReviewedDisplay = useMemo(() => {
    if (task.type === "new" || task.revision_number === 0) return "-";
    if (task.prev_completed_at) return task.prev_completed_at.slice(0, 10);
    const priorCompleted = seriesTasks
      .filter((t) => t.id !== task.id && Boolean(t.is_completed) && t.completed_at)
      .sort((a, b) => (a.completed_at || "").localeCompare(b.completed_at || ""));
    if (priorCompleted.length === 0) return "-";
    // Use the previous revision's earliest recorded completed_at date
    const prev = priorCompleted[priorCompleted.length - 1];
    return (prev.completed_at || "").slice(0, 10) || "-";
  }, [seriesTasks, task.id, task.type, task.revision_number, task.prev_completed_at]);

  // 3. Next scheduled date (shown when this task is already completed)
  const nextScheduledDisplay = useMemo(() => {
    const upcoming = seriesTasks
      .filter((t) => t.id !== task.id && !t.is_completed)
      .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
    if (upcoming.length > 0) return upcoming[0].scheduled_date;
    return note.next_review_date || "-";
  }, [seriesTasks, task.id, note.next_review_date]);

  const CUSTOM_INTERVALS = [
    { days: 1, label: "+1d" },
    { days: 3, label: "+3d" },
    { days: 7, label: "+7d" },
    { days: 21, label: "+21d" },
    { days: 90, label: "+90d" },
    { days: 180, label: "+180d" },
  ];

  const patternLabel =
    note.pattern === "A"
      ? zh
        ? "2ⁿ 階級"
        : "2ⁿ"
      : note.pattern === "B"
        ? zh
          ? "3ⁿ 階級"
          : "3ⁿ"
        : "FSRS";
  const effectiveScheduleMode = note.pattern === "C" ? scheduleMode : "grade";
  const isStagePattern = note.pattern === "A" || note.pattern === "B";

  const renderCompletionFooter = () => (
    <div className="pt-4 max-md:pb-[env(safe-area-inset-bottom)] border-t border-zinc-200 space-y-3">
      {task.type === "practice" ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-zinc-500">
            {zh
              ? "單次練習不會更動既有的複習排程。"
              : "Single practice does not alter your spaced repetition schedule."}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
            >
              {zh ? "關閉" : "Close"}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleCompleteWithGrade()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2 max-md:flex-1 max-md:min-h-[46px] max-md:text-sm rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              <span>{zh ? "完成練習" : "Finish"}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {effectiveScheduleMode === "grade" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-900">
                  {zh ? "本次評分" : "Session Grade"}
                </span>
                <span className="text-xs text-zinc-500">
                  {reviewGradeLabel(rating, lang)} · {reviewGradeHint(rating, lang)}
                </span>
              </div>
              <p className="text-[11px] font-mono text-zinc-400">
                {isStagePattern
                  ? zh
                    ? "忘了 降一階 · 困難 維持 · 記得／簡單 升一階（最長 180 天）"
                    : "Again: step back · Hard: stay · Good / Easy: step up (max 180 days)"
                  : zh
                    ? "FSRS 依評分與記憶狀態排下次複習（最長 180 天）"
                    : "FSRS schedules the next review from this grade (max 180 days)"}
              </p>
              <div className="grid grid-cols-4 gap-2">
                {REVIEW_GRADES.map((grade) => (
                  <button
                    key={grade}
                    type="button"
                    onClick={() => setRating(grade)}
                    title={reviewGradeHint(grade, lang)}
                    className={`py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      rating === grade
                        ? "bg-zinc-950 text-white border-zinc-950"
                        : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
                    }`}
                  >
                    <span className="font-mono mr-1">{grade}</span>
                    {reviewGradeLabel(grade, lang)}
                  </button>
                ))}
              </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-900">
              {zh ? "自訂間隔" : "Custom Interval"}
            </span>
            <div className="inline-flex items-center gap-1.5 text-xs font-mono text-zinc-600">
              <span>+</span>
              <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCustomDays((d) => Math.max(1, d - 1))}
                  className="px-2 py-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950 transition-colors cursor-pointer"
                  aria-label="Decrease days"
                >
                  <Minus size={12} />
                </button>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={customDays}
                  onChange={(e) => setCustomDays(Math.min(180, Math.max(1, Number(e.target.value) || 1)))}
                  className="w-12 py-1 bg-transparent text-center font-mono text-xs font-semibold text-zinc-950 focus:outline-none border-x border-zinc-100"
                />
                <button
                  type="button"
                  onClick={() => setCustomDays((d) => Math.min(180, d + 1))}
                  className="px-2 py-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950 transition-colors cursor-pointer"
                  aria-label="Increase days"
                >
                  <Plus size={12} />
                </button>
              </div>
              <span>{zh ? "天" : "days"}</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-zinc-400 px-0.5">
              <span>{zh ? "← 短期強化" : "← Short-term"}</span>
              <span>{zh ? "長期鞏固 →" : "Long-term →"}</span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {CUSTOM_INTERVALS.map((item) => (
                <button
                  key={item.days}
                  type="button"
                  onClick={() => setCustomDays(item.days)}
                  className={`py-2 rounded-xl border text-xs font-mono font-semibold transition-colors cursor-pointer ${
                    customDays === item.days
                      ? "bg-zinc-950 text-white border-zinc-950"
                      : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100">
            <span className="text-[11px] font-medium text-zinc-500">
              {zh ? "基準日" : "Anchor"}
            </span>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-100 border border-zinc-200">
              <button
                type="button"
                onClick={() => onAnchorOptionChange("B")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  anchorOption === "B"
                    ? "bg-zinc-950 text-white"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {zh ? "原排程日" : "Scheduled"}
              </button>
              <button
                type="button"
                onClick={() => onAnchorOptionChange("A")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  anchorOption === "A"
                    ? "bg-zinc-950 text-white"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {zh ? "今天" : "Today"}
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="max-md:hidden px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
            >
              {zh ? "關閉" : "Close"}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() =>
                void (effectiveScheduleMode === "grade"
                  ? handleCompleteWithGrade()
                  : handleQuickCompleteDays(customDays))
              }
              className="inline-flex items-center justify-center gap-2 px-5 py-2 max-md:flex-1 max-md:min-h-[46px] max-md:text-sm rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
            >
              {submitting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <CheckCircle2 size={14} />
              )}
              <span>
                {effectiveScheduleMode === "grade"
                  ? zh
                    ? "完成複習"
                    : "Complete"
                  : zh
                    ? `排程 +${customDays} 天`
                    : `Schedule +${customDays}d`}
              </span>
            </button>
          </div>
        </>
      )}
    </div>
  );

  const viewTabs = (
    <div className="inline-flex items-center p-0.5 rounded-xl bg-zinc-200/75 border border-zinc-200">
              <button
                type="button"
                onClick={() => setMode("note")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  mode === "note"
                    ? "bg-zinc-950 text-white"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {zh ? "筆記" : "Notes"}
              </button>
              <button
                type="button"
                disabled={loadingQs}
                onClick={() => setMode(activeQuizSlice.length > 0 ? "quiz" : "setup")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  mode !== "note"
                      ? "bg-zinc-950 text-white cursor-pointer"
                      : "text-zinc-600 hover:text-zinc-950 cursor-pointer"
                }`}
                title={
                  !expectedHasQuestions
                    ? zh
                      ? "題庫還沒有題目，可以用外部 AI 測驗"
                      : "The bank is empty; another AI can quiz you"
                    : zh
                      ? `測驗（共 ${expectedQuestionCount} 題）`
                      : `Quiz (${expectedQuestionCount})`
                }
              >
                {showLoadingQs ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Play size={11} />
                )}
                <span>
                  {zh ? "測驗" : "Quiz"}
                  {expectedHasQuestions ? ` (${expectedQuestionCount})` : ""}
                </span>
              </button>
              {mode === "quiz" && (
                <button
                  type="button"
                  aria-pressed={split}
                  onClick={() => setSplit(!split)}
                  className={`hidden lg:block px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    split ? "bg-white text-zinc-950 shadow-xs" : "text-zinc-600 hover:text-zinc-950"
                  }`}
                >
                  {zh ? "並排筆記" : "Note beside"}
                </button>
              )}
            </div>
  );
  const quizStatus = mode === "quiz" && !quizSubmitted && quizHud && (() => {
              const remaining =
                quizHud.timeLimitSeconds !== null
                  ? quizHud.timeLimitSeconds - quizHud.elapsedSeconds
                  : null;
              const isOvertime = remaining !== null && remaining <= 0;
              const isWarning = remaining !== null && remaining > 0 && remaining <= 60;
              const timerLabel =
                remaining !== null
                  ? isOvertime
                    ? `${zh ? "超時" : "Over"} +${formatQuizDuration(-remaining)}`
                    : formatQuizDuration(remaining)
                  : formatQuizDuration(quizHud.elapsedSeconds);
              return (
                <div className="flex items-center justify-center gap-2">
                  <QuizProgressNav
                    variant="external"
                    answeredCount={quizHud.answeredCount}
                    totalCount={quizHud.totalCount}
                    items={quizHud.questions}
                    onJump={(idx) => quizJumpRef.current?.(idx)}
                    lang={lang}
                  />
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-mono font-medium ${
                      isOvertime
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : isWarning
                          ? "border-amber-300 bg-amber-50 text-amber-800"
                          : "border-zinc-200 bg-white text-zinc-700"
                    }`}
                    title={
                      quizHud.totalCount > 0 && quizHud.answeredCount >= quizHud.totalCount
                        ? zh
                          ? "已全部作答，停止計時"
                          : "All answered; timer stopped"
                        : quizHud.timeLimitSeconds !== null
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
                  <button
                    type="button"
                    disabled={quizHud.answeredCount === 0 || quizHud.submittingSession}
                    onClick={() => quizSubmitRef.current?.()}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11px] font-medium cursor-pointer transition-colors"
                  >
                    {quizHud.submittingSession ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={12} />
                    )}
                    <span>{phone ? (zh ? "交卷" : "Finish") : zh ? "完成本次測驗" : "Finish Session"}</span>
                  </button>
                </div>
              );
            })();
  const progressLine = mode === "quiz" && !quizSubmitted && quizHud && (
            <div className="h-0.5 w-full bg-zinc-200/70">
              <div
                className="h-full bg-zinc-950 transition-all duration-300"
                style={{
                  width: `${
                    quizHud.totalCount > 0
                      ? Math.round((quizHud.answeredCount / quizHud.totalCount) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          );
  const scheduleSwitch = task.type === "practice" ? (
              <span className="px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200 text-[11px] font-mono text-zinc-600">
                {zh ? "單次練習" : "Practice"}
              </span>
            ) : isStagePattern ? (
              <span className="px-2.5 py-1 rounded-lg bg-zinc-950 text-white text-[11px] font-medium">
                {patternLabel}
              </span>
            ) : (
              <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-200/75 border border-zinc-200">
                <button
                  type="button"
                  onClick={() => setScheduleMode("grade")}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    scheduleMode === "grade"
                      ? "bg-zinc-950 text-white"
                      : "text-zinc-600 hover:text-zinc-950"
                  }`}
                >
                  {patternLabel}
                </button>
                <button
                  type="button"
                  onClick={() => setScheduleMode("custom")}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    scheduleMode === "custom"
                      ? "bg-zinc-950 text-white"
                      : "text-zinc-600 hover:text-zinc-950"
                  }`}
                >
                  {zh ? "指定" : "Custom"}
                </button>
              </div>
            );
  const stepLabel =
    task.revision_number === 0
      ? zh
        ? "首次學習"
        : "First study"
      : zh
        ? `第 ${task.revision_number} 次複習`
        : `Review #${task.revision_number}`;
  const backToSetup = () => {
    setActiveQuizSlice([]);
    setQuizSubmitted(false);
    setQuizHud(null);
    setMode("setup");
  };
  // The tabs switch between note and quiz and keep the answers; closing ends the whole review.
  const unfinished = activeQuizSlice.length > 0 && !quizSubmitted ? (quizHud?.answeredCount ?? 0) : 0;
  const requestClose = () => (unfinished > 0 ? setLeaving(true) : onClose());

  return (
    <>
      <ModalShell
        open
        tier="base"
        scrollBackdrop
        fullBleed={fullscreen}
        closeOnEscape={fullscreen && !phone && !deleteDialogOpen}
        closeOnBackdrop={false}
        onClose={() => setFullscreen(false)}
        onBack={requestClose}
        backdropClassName="fixed inset-0 z-[60] overflow-y-auto bg-black/50 backdrop-blur-xs"
      >
        <div
          ref={cardRef}
          className={`relative bg-white text-zinc-950 w-full overflow-clip text-left ${
            fullscreen ? "min-h-dvh" : "rounded-2xl shadow-2xl border border-zinc-200 max-w-3xl my-auto"
          }`}
        >
        {phone ? (
          <>
            <QuickNotesButton lang={lang} place="fullscreen" />
            <PhoneTopBar
              lang={lang}
              onBack={requestClose}
              close
              onMore={() => setMoreOpen(true)}
              below={
                <>
                  {quizStatus && <div className="pb-2">{quizStatus}</div>}
                  {progressLine}
                </>
              }
            >
              {viewTabs}
            </PhoneTopBar>
            {mode === "note" && (
              <div className="px-5 pt-5">
                <h3 className="text-[22px] font-bold font-display leading-snug">{task.note_title}</h3>
                <p className="mt-1.5 truncate text-xs text-zinc-500">
                  {[stepLabel, masteryMeta.label, tagText(task.note_tags, lang, tagLabel(UNTAGGED_KEY, lang))].join(" · ")}
                </p>
              </div>
            )}
          </>
        ) : (
          <>
        {/* Header */}
        <div className="flex justify-between items-start gap-4 px-6 py-5 border-b border-zinc-200">
          <div className="space-y-2 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <NoteKindLabel kind={note.kind} />
              <span className="px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-[11px] font-medium text-zinc-700">
                {tagText(task.note_tags, lang, tagLabel(UNTAGGED_KEY, lang))}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-zinc-950 text-white text-[11px] font-mono">
                {task.revision_number === 0
                  ? zh
                    ? "首次學習"
                    : "Initial Study"
                  : zh
                    ? `本系列第 ${task.revision_number} 次複習`
                    : `Revision #${task.revision_number}`}
              </span>
              {task.is_completed ? (
                <span className="px-2 py-0.5 rounded-md border border-zinc-300 bg-zinc-50 text-zinc-600 text-[11px] font-medium">
                  {zh ? "已完成" : "Completed"}
                </span>
              ) : null}
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-200 bg-white text-[11px] font-medium ${masteryMeta.textClass}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${masteryMeta.dotClass}`} />
                {masteryMeta.label}
              </span>
            </div>
            <h3 className="text-xl font-bold font-display text-zinc-950 leading-snug">
              {task.note_title}
            </h3>
            {/* Trackable Review Metadata Strip */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-mono text-zinc-500 pt-0.5">
              {task.is_completed ? (
                <>
                  <span>
                    {zh ? "完成日期" : "Completed"}:{" "}
                    <strong className="text-zinc-800">
                      {(task.completed_at || task.scheduled_date).slice(0, 10)}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    {zh ? "下次排程" : "Next"}:{" "}
                    <strong className="text-zinc-800">{nextScheduledDisplay}</strong>
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1">
                    {zh ? "本次排程" : "Scheduled"}:{" "}
                    {onRescheduleTask ? (
                      <CustomDatePicker
                        variant="inline"
                        value={task.scheduled_date}
                        disabled={savingDate}
                        onChange={(val) => void handleDateChange(val)}
                        lang={lang}
                        ariaLabel={zh ? "修改排程日期" : "Change scheduled date"}
                        title={zh ? "可改到過去或未來的日期" : "Past or future dates allowed"}
                      />
                    ) : (
                      <strong className="text-zinc-800">{task.scheduled_date}</strong>
                    )}
                  </span>
                  <span>·</span>
                  <span>
                    {zh ? "上次複習" : "Last Reviewed"}:{" "}
                    <strong className="text-zinc-800">{lastReviewedDisplay}</strong>
                  </span>
                </>
              )}
              <span>·</span>
              <span>
                {zh ? "系列累計完成" : "Series Done"}:{" "}
                <strong className="text-zinc-800">{seriesCompletedCount}</strong>
              </span>
              <span>·</span>
              <span>
                {zh ? "間隔" : "Interval"}:{" "}
                <strong className="text-zinc-800">{task.interval_days || note.interval_days || 0}d</strong>
              </span>

            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <FullscreenButton fullscreen={fullscreen} onChange={setFullscreen} lang={lang} />
            <button
              type="button"
              onClick={requestClose}
              className="text-zinc-400 hover:text-zinc-900 p-1.5 rounded-lg transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Compact Segmented View Tabs (Note vs Quiz) + Centered Quiz HUD + Schedule Mode + Delete */}
        <div className="sticky top-0 z-20 bg-zinc-50/95 backdrop-blur-md border-b border-zinc-200">
          <div className="px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            {viewTabs}
            {quizStatus}
            <div className="flex flex-wrap items-center gap-1.5">
            {scheduleSwitch}

            <button
              type="button"
              onClick={() => setQuestionManagerOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-zinc-700 text-[11px] font-medium transition-colors cursor-pointer"
            >
              <SlidersHorizontal size={12} />
              <span>{zh ? "題庫" : "Bank"}</span>
            </button>

            <button
              type="button"
              onClick={() => setDeleteDialogOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-950 hover:text-white text-zinc-600 text-[11px] font-medium transition-colors cursor-pointer"
            >
              <Trash2 size={12} />
              <span>{zh ? "刪除" : "Delete"}</span>
            </button>
          </div>
          </div>
          {progressLine}
        </div>
          </>
        )}

        {errorMsg && (
          <div className="mx-6 mt-4 px-4 py-2.5 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-800">
            {errorMsg}
          </div>
        )}

        {/* STAGE 1: NOTE CONTENT (Unified Markdown + KaTeX Renderer) + Direct Rating Bar */}
        {/* Hidden instead of removed, so the reading position survives a look at the quiz */}
          <div className={mode === "note" ? "px-5 md:px-6 py-3 md:py-5 space-y-5 max-w-4xl mx-auto" : "hidden"}>
            <div
              className={
                fullscreen ? "py-2" : "bg-zinc-50/70 border border-zinc-200 rounded-xl px-6 py-5 max-h-[44vh] overflow-y-auto"
              }
            >
              <NoteProse
                noteId={note.id}
                html={renderedNoteHtml}
                lang={lang}
                className={phone && opensWithTitle(note.content, task.note_title) ? "hide-title" : undefined}
              />
            </div>

            {/* Direct Completion Bar (Four-level Grade OR Custom Interval) */}
            {mode === "note" && renderCompletionFooter()}
          </div>

        {/* STAGE 2: UNIFIED QUIZ SETUP GATE */}
        {mode === "setup" && (
          <div className="px-5 md:px-6 pt-5 md:py-6 space-y-5 max-w-4xl mx-auto">
            <div className="max-md:hidden flex items-center justify-between">
              <button
                type="button"
                onClick={() => setMode("note")}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
              >
                ← {zh ? "返回筆記" : "Back"}
              </button>
            </div>

            <QuizSetupPanel
              noteId={note.id}
              questions={allQuestions}
              masteryMap={masteryMap}
              lang={lang}
              onCancel={() => setMode("note")}
              onStart={(picked, opts) => {
                setActiveQuizSlice(picked);
                setQuizTimeLimitMinutes(opts?.timeLimitMinutes ?? null);
                setQuizSubmitted(false);
                setMode("quiz");
              }}
            />
          </div>
        )}

        {/* STAGE 3: ACTIVE RECALL QUIZ + GRADED COMPLETION (kept mounted across Note switches) */}
        {activeQuizSlice.length > 0 && (
          <div className={mode === "quiz" ? (split ? "lg:grid lg:grid-cols-2" : "max-w-4xl mx-auto") : "hidden"}>
          <div className="min-w-0 px-5 md:px-6 max-md:pt-4 pb-6 space-y-5">
            <div className="max-md:hidden pt-4 flex items-center justify-between">
              <button
                type="button"
                onClick={backToSetup}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
              >
                ← {zh ? "返回題目設定" : "Back to Quiz Setup"}
              </button>
              <button
                type="button"
                onClick={() => setMode("note")}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
              >
                {zh ? "查看原筆記" : "View Note"}
              </button>
            </div>

            <div>
              <QuizPanel
                note={note}
                lang={lang}
                initialQuestions={activeQuizSlice}
                standalone={false}
                mode={task.type === "practice" ? "practice" : "revision"}
                timeLimitMinutes={quizTimeLimitMinutes}
                timerPaused={mode !== "quiz"}
                externalHud
                onHudStateChange={setQuizHud}
                submitTriggerRef={quizSubmitRef}
                jumpToQuestionRef={quizJumpRef}
                collapseQuestionsOnSubmit
                onStatsChanged={onRefresh}
                onSessionSubmitted={(summary) => {
                  setRating(summary.suggestedRating as ReviewGrade);
                  setQuizSubmitted(true);
                }}
                onClose={() => setMode("note")}
              />
            </div>

            {quizSubmitted && renderCompletionFooter()}
          </div>
          {split && (
            <div className="hidden lg:block sticky top-16 h-[calc(100dvh-4rem)] min-w-0 overflow-y-auto border-l border-zinc-200 px-8 py-6">
              <NoteProse noteId={note.id} html={renderedNoteHtml} lang={lang} />
            </div>
          )}
          </div>
        )}

        </div>
      </ModalShell>

      <PhoneSheet
        open={phone && moreOpen}
        onClose={() => setMoreOpen(false)}
        title={zh ? "這次複習" : "This review"}
        lang={lang}
      >
        <dl className="space-y-3 pb-3 text-sm">
          {(
            [
              [
                task.is_completed ? (zh ? "完成日期" : "Completed") : zh ? "本次排程" : "Scheduled",
                task.is_completed ? (
                  (task.completed_at || task.scheduled_date).slice(0, 10)
                ) : onRescheduleTask ? (
                  <CustomDatePicker
                    variant="inline"
                    value={task.scheduled_date}
                    disabled={savingDate}
                    onChange={(val) => void handleDateChange(val)}
                    lang={lang}
                    ariaLabel={zh ? "修改排程日期" : "Change scheduled date"}
                  />
                ) : (
                  task.scheduled_date
                ),
              ],
              task.is_completed
                ? [zh ? "下次排程" : "Next", nextScheduledDisplay]
                : [zh ? "上次複習" : "Last reviewed", lastReviewedDisplay],
              [zh ? "系列累計完成" : "Series done", seriesCompletedCount],
              [zh ? "間隔" : "Interval", `${task.interval_days || note.interval_days || 0}d`],
              [zh ? "排程方式" : "Scheduling", scheduleSwitch],
            ] as [string, ReactNode][]
          ).map(([label, value]) => (
            <div key={label} className="flex min-h-8 items-center justify-between gap-4">
              <dt className="text-zinc-500">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="border-t border-zinc-200 pt-2">
          {mode === "quiz" && (
            <SheetAction
              icon={<RotateCcw size={17} />}
              label={zh ? "重新選題" : "Choose questions again"}
              onClick={() => {
                setMoreOpen(false);
                backToSetup();
              }}
            />
          )}
          <SheetAction
            icon={<SlidersHorizontal size={17} />}
            label={zh ? "題庫" : "Question bank"}
            detail={String(expectedQuestionCount)}
            onClick={() => {
              setMoreOpen(false);
              setQuestionManagerOpen(true);
            }}
          />
          <SheetAction
            danger
            icon={<Trash2 size={17} />}
            label={zh ? "刪除排程" : "Delete schedule"}
            onClick={() => {
              setMoreOpen(false);
              setDeleteDialogOpen(true);
            }}
          />
        </div>
      </PhoneSheet>

      {deleteDialogOpen && (
          <ModalShell open tier="nested" dismissDisabled={!!deletingScope} onClose={() => setDeleteDialogOpen(false)}>
            <div className="bg-white border border-zinc-200 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-base font-bold font-display text-zinc-950">
                    {zh ? "刪除排程" : "Delete Schedule"}
                  </h4>
                  <p className="text-xs text-zinc-500 mt-1">
                    {zh
                      ? "僅移除行事曆排程，筆記庫與題庫會完整保留。"
                      : "Only scheduled tasks are removed. Notes and questions remain intact."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteDialogOpen(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-zinc-900 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!!deletingScope}
                  onClick={() => void handleDeleteWithScope("single")}
                  className="w-full text-left px-4 py-3 rounded-xl border border-zinc-200 hover:border-zinc-950 hover:bg-zinc-50 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-zinc-950">
                    {zh ? "1. 只刪除此筆" : "1. This task only"}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {zh
                      ? `僅移除 ${task.scheduled_date} 這一筆排程。`
                      : `Removes only the task on ${task.scheduled_date}.`}
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!!deletingScope}
                  onClick={() => void handleDeleteWithScope("future")}
                  className="w-full text-left px-4 py-3 rounded-xl border border-zinc-200 hover:border-zinc-950 hover:bg-zinc-50 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-zinc-950">
                    {zh ? "2. 刪除此後待辦" : "2. This & upcoming pending"}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {zh
                      ? "移除此筆及後續待複習排程，保留歷史紀錄。"
                      : "Removes pending tasks while keeping completed history."}
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!!deletingScope}
                  onClick={() => void handleDeleteWithScope("all")}
                  className="w-full text-left px-4 py-3 rounded-xl border border-zinc-900 bg-zinc-950 hover:bg-zinc-800 text-white transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold">
                    {zh ? "3. 刪除整個系列" : "3. Entire series"}
                  </div>
                  <div className="text-[11px] text-zinc-300 mt-0.5">
                    {zh
                      ? "清空行事曆上此系列的所有排程（已完成統計仍保留）。"
                      : "Clears all calendar tasks in this series (completed statistics are preserved)."}
                  </div>
                </button>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteDialogOpen(false)}
                  className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
                >
                  {zh ? "取消" : "Cancel"}
                </button>
              </div>
            </div>
          </ModalShell>
      )}

      <LeaveQuizDialog
        open={leaving}
        answered={unfinished}
        lang={lang}
        onLeave={onClose}
        onStay={() => {
          setLeaving(false);
          setMode("quiz");
        }}
      />

      {questionManagerOpen && (
        <QuestionBankManagerModal
          note={note}
          initialQuestions={allQuestions}
          lang={lang}
          onChanged={() => {
            setBankRefreshKey((k) => k + 1);
            void onRefresh();
          }}
          onClose={() => setQuestionManagerOpen(false)}
        />
      )}
    </>
  );
}
