import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import type { MentorionLang } from "../i18n";
import type { Note, Task } from "../types";
import { toLocalDateStr } from "../utils/date";
import {
  findPendingRevision,
  scheduleNoteTask,
  type SchedulePattern,
  type TaskScheduleDraft,
} from "../utils/taskSchedule";
import { ModalShell } from "./ModalShell";
import { TaskScheduleFields } from "./TaskScheduleFields";

interface ScheduleNoteModalProps {
  note: Note;
  tasks: Task[];
  lang: MentorionLang;
  onScheduled: () => Promise<void> | void;
  onClose: () => void;
}

/** Turns the open note into a task without leaving the reader. Mount it only while open. */
export function ScheduleNoteModal({ note, tasks, lang, onScheduled, onClose }: ScheduleNoteModalProps) {
  const zh = lang === "zh-Hant";
  const { notifySuccess, notifyError } = useActionNotify();
  const pending = findPendingRevision(tasks, note.id);
  const archived = note.status === "archived";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<TaskScheduleDraft>({
    type: pending || archived ? "practice" : "new",
    // A reviewed note keeps its pattern unless the user changes it.
    pattern: note.last_reviewed_at ? (note.pattern as SchedulePattern) : "C",
    firstDate: toLocalDateStr(),
    isAllDay: true,
    startTime: "09:00",
    endTime: "10:00",
  });

  let blockedReason: string | null = null;
  if (draft.type === "new" && archived) {
    blockedReason = zh
      ? "此筆記已封存，只能加 Practice；要排複習請先取消封存。"
      : "This note is archived: only Practice can be added. Unarchive it to schedule reviews.";
  } else if (draft.type === "new" && pending) {
    blockedReason = zh
      ? `此筆記已有待辦複習（${pending.scheduled_date}），每篇最多一筆；要額外練習請選 Practice。`
      : `A review is already pending on ${pending.scheduled_date} (one per note). Choose Practice for an extra session.`;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || blockedReason) return;
    setSaving(true);
    setError(null);
    try {
      await scheduleNoteTask(note.id, draft);
      notifySuccess(
        zh ? `已加入任務：${draft.firstDate}` : `Task added for ${draft.firstDate}`,
      );
      await onScheduled();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      notifyError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open onClose={onClose} dismissDisabled={saving} ariaLabelledBy="schedule-note-title">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl border border-zinc-200 bg-white shadow-2xl p-5 sm:p-6 space-y-5 text-left text-sm"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="schedule-note-title" className="text-base font-bold font-display text-zinc-950">
              {zh ? "加入任務" : "Add Task"}
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5 line-clamp-2">{note.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={zh ? "關閉" : "Close"}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <TaskScheduleFields
          value={draft}
          onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
          lang={lang}
        />

        {(blockedReason || error) && (
          <div
            role="alert"
            className="rounded-xl border border-zinc-900 bg-zinc-50 px-4 py-3 text-xs text-zinc-800"
          >
            {blockedReason || error}
          </div>
        )}

        <div className="flex justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-xs font-medium text-zinc-700 cursor-pointer"
          >
            {zh ? "取消" : "Cancel"}
          </button>
          <button
            type="submit"
            disabled={saving || Boolean(blockedReason)}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer"
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            <span>{zh ? "加入任務" : "Add Task"}</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
