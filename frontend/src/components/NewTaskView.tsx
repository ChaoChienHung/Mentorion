import { useEffect, useState } from "react";
import { Loader2, PlusCircle, Sparkles } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import { MENTORION_COPY, type MentorionLang } from "../i18n";
import type { Note, Task } from "../types";
import { findPendingRevision, scheduleNoteTask, type TaskScheduleDraft } from "../utils/taskSchedule";
import { NotePicker } from "./NotePicker";
import { TaskScheduleFields } from "./TaskScheduleFields";

export interface NewTaskViewProps {
  notes: Note[];
  tasks: Task[];
  lang: MentorionLang;
  taskType: "new" | "practice";
  onTaskTypeChange: (next: "new" | "practice") => void;
  firstDate: string;
  onFirstDateChange: (isoDate: string) => void;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  onScheduled: (scheduledDate: string) => Promise<void>;
  onCancel: () => void;
  onNavigateTab: (tab: "schema" | "reading") => void;
}

export function NewTaskView({
  notes,
  tasks,
  lang,
  taskType,
  onTaskTypeChange,
  firstDate,
  onFirstDateChange,
  authFetch,
  onScheduled,
  onCancel,
  onNavigateTab,
}: NewTaskViewProps) {
  const t = MENTORION_COPY[lang];
  const { notifySuccess, notifyError } = useActionNotify();
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(null);
  const [selectedNoteQuestionCount, setSelectedNoteQuestionCount] = useState<number | null>(null);
  const [checkingQuestions, setCheckingQuestions] = useState(false);
  const [generatingForTask, setGeneratingForTask] = useState(false);
  const [taskQuestionMsg, setTaskQuestionMsg] = useState<string | null>(null);
  const [localSchedule, setLocalSchedule] = useState<Omit<TaskScheduleDraft, "type" | "firstDate">>({
    pattern: "C",
    isAllDay: true,
    startTime: "09:00",
    endTime: "10:00",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Type and date live in App so other pages can pre-fill them.
  const schedule: TaskScheduleDraft = { ...localSchedule, type: taskType, firstDate };
  const updateSchedule = ({ type, firstDate: nextDate, ...rest }: Partial<TaskScheduleDraft>) => {
    if (type) onTaskTypeChange(type);
    if (nextDate) onFirstDateChange(nextDate);
    setLocalSchedule((prev) => ({ ...prev, ...rest }));
  };

  const targetNote = notes.find((n) => n.id === selectedNoteId);
  const targetNoteId = targetNote?.id;

  useEffect(() => {
    if (!targetNoteId) return;
    let cancelled = false;
    setCheckingQuestions(true);
    setSelectedNoteQuestionCount(null);
    setTaskQuestionMsg(null);
    authFetch("/api/quiz/load", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note_id: targetNoteId, generate_if_empty: false }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setSelectedNoteQuestionCount((data.questions || []).length);
        }
      })
      .catch(() => {
        if (!cancelled) setSelectedNoteQuestionCount(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingQuestions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authFetch, targetNoteId]);

  const handleGenerateQuestionsForNote = async () => {
    if (!targetNote) return;
    setGeneratingForTask(true);
    setTaskQuestionMsg(null);
    try {
      const res = await authFetch("/api/quiz/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: targetNote.id,
          title: targetNote.title,
          content: targetNote.content,
          count: 3,
          question_types: ["mcq", "short_answer", "short_essay"],
          adaptive_mix: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to generate questions");
      const count = (data.questions || []).length;
      setSelectedNoteQuestionCount((prev) => (prev ?? 0) + count);
      const msg =
        lang === "zh-Hant"
          ? `已透過 LLM 新增 ${count} 題至集中題庫`
          : `Generated ${count} new question(s) into question bank`;
      setTaskQuestionMsg(msg);
      notifySuccess(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTaskQuestionMsg(msg);
      notifyError(msg);
    } finally {
      setGeneratingForTask(false);
    }
  };

  const activeRevisionForNote = targetNote ? findPendingRevision(tasks, targetNote.id) : undefined;
  const blockedBySingleRevision =
    taskType === "new" && Boolean(activeRevisionForNote);

  return (
    <div
      className="phone-plain max-w-3xl mx-auto bg-white rounded-3xl border border-zinc-200/75 p-6 sm:p-9 shadow-[0_1px_3px_rgba(15,23,42,0.04)] text-left space-y-7 mentorion-view-enter"
      id="view-add-task"
    >
      <div className="flex items-center gap-4 border-b border-zinc-200/80 pb-5">
        <div className="max-md:hidden p-3 bg-zinc-100 text-zinc-900 rounded-xl">
          <PlusCircle size={22} />
        </div>
        <div>
          <h3 className="font-bold text-zinc-950 text-xl font-display">
            {lang === "zh-Hant" ? "從筆記庫排定複習計畫" : "Schedule Review from Library"}
          </h3>
          <p className="max-md:hidden text-xs text-zinc-400 uppercase font-mono tracking-wider mt-0.5">
            Schedule Study Trajectory
          </p>
        </div>
      </div>

      {notes.length === 0 ? (
        <div className="py-10 text-center space-y-4">
          <p className="text-sm text-zinc-500">
            {lang === "zh-Hant"
              ? "筆記庫中尚未有筆記。請先從「匯入筆記」匯入，或在「筆記庫」中建立筆記。"
              : "Your Library is empty. Import notes or create one in Library first."}
          </p>
          <div className="flex justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigateTab("schema")}
              className="px-5 py-2.5 rounded-xl bg-zinc-950 text-white text-sm font-medium cursor-pointer"
            >
              {t.navSchema}
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab("reading")}
              className="px-5 py-2.5 rounded-xl border border-zinc-200 bg-white text-zinc-800 text-sm font-medium cursor-pointer"
            >
              {t.navReading}
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!targetNote || blockedBySingleRevision) return;
            setIsSubmitting(true);
            setTaskQuestionMsg(null);
            try {
              await scheduleNoteTask(targetNote.id, schedule, authFetch);
              notifySuccess(
                lang === "zh-Hant"
                  ? `已排程「${targetNote.title}」`
                  : `Scheduled "${targetNote.title}"`,
              );
              await onScheduled(firstDate);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              setTaskQuestionMsg(msg);
              notifyError(msg);
            } finally {
              setIsSubmitting(false);
            }
          }}
          className="space-y-6 text-sm"
        >
          {/* Library Note Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
              {lang === "zh-Hant" ? "選擇筆記庫中的筆記" : "Select Note from Library"}
            </label>
            <NotePicker
              notes={notes}
              tasks={tasks}
              lang={lang}
              value={selectedNoteId}
              onChange={setSelectedNoteId}
            />
          </div>

          {blockedBySingleRevision && activeRevisionForNote && (
            <div className="rounded-xl border border-zinc-900 bg-zinc-50 px-4 py-3 text-xs text-zinc-800">
              {lang === "zh-Hant"
                ? `此筆記目前已有待辦複習排程（${activeRevisionForNote.scheduled_date}）。每篇筆記最多同時存在一筆待辦 Revision；若要額外練習，請將 Task Type 切換為 Practice。`
                : `This note already has an active Revision scheduled for ${activeRevisionForNote.scheduled_date}. Only one active Revision is allowed per note; switch Task Type to Practice for extra sessions.`}
            </div>
          )}

          {/* Question Bank Ownership Check */}
          {targetNote && (
            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  {lang === "zh-Hant" ? "題庫狀態" : "Question Bank Status"}
                </div>
                <div className="text-sm font-medium text-zinc-900">
                  {checkingQuestions
                    ? lang === "zh-Hant"
                      ? "檢查題庫中..."
                      : "Checking question bank..."
                    : (selectedNoteQuestionCount ?? 0) > 0
                      ? lang === "zh-Hant"
                        ? `此筆記已有 ${selectedNoteQuestionCount} 題可供複習`
                        : `${selectedNoteQuestionCount} question(s) ready for review`
                      : lang === "zh-Hant"
                        ? "此筆記尚無對應題目，可直接由 LLM 生成"
                        : "No questions owned by this note yet — generate now"}
                </div>
                {taskQuestionMsg && (
                  <div className="text-xs text-zinc-600">{taskQuestionMsg}</div>
                )}
              </div>

              <button
                type="button"
                disabled={generatingForTask}
                onClick={() => void handleGenerateQuestionsForNote()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer shrink-0"
              >
                {generatingForTask ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Sparkles size={13} />
                )}
                <span>
                  {(selectedNoteQuestionCount ?? 0) > 0
                    ? lang === "zh-Hant"
                      ? "再生成新題目 (LLM)"
                      : "Generate More (LLM)"
                    : lang === "zh-Hant"
                      ? "立即建立題目 (LLM)"
                      : "Create Questions (LLM)"}
                </span>
              </button>
            </div>
          )}

          <TaskScheduleFields value={schedule} onChange={updateSchedule} lang={lang} />

          {/* Submitting Buttons */}
          <div className="flex gap-3.5 pt-4">
            <button
              type="button"
              onClick={onCancel}
              className="w-1/2 py-3 bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 font-medium text-sm rounded-xl transition-colors cursor-pointer"
            >
              {lang === "zh-Hant" ? "取消" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !targetNote || blockedBySingleRevision}
              className="w-1/2 py-3 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium text-sm rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSubmitting && <Loader2 size={14} className="animate-spin" />}
              <span>{lang === "zh-Hant" ? "啟動複習計畫" : "Schedule Review"}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
