import type { Task } from "../types";
import { readApiError } from "./apiError";

export type SchedulePattern = "A" | "B" | "C";

export interface TaskScheduleDraft {
  type: "new" | "practice";
  pattern: SchedulePattern;
  firstDate: string;
  isAllDay: boolean;
  startTime: string;
  endTime: string;
}

/** A note has at most one pending non-practice task; the backend rejects a second one with 409. */
export function findPendingRevision(tasks: Task[], noteId: number): Task | undefined {
  return tasks.find(
    (tk) => tk.note_id === noteId && !tk.is_completed && !tk.is_archived && tk.type !== "practice",
  );
}

/** Creates the task; throws an Error with the backend's message on failure. */
export async function scheduleNoteTask(
  noteId: number,
  draft: TaskScheduleDraft,
  fetcher: (url: string, options?: RequestInit) => Promise<Response> = fetch,
): Promise<void> {
  const res = await fetcher("/api/tasks/from-note", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      note_id: noteId,
      type: draft.type,
      pattern: draft.pattern,
      first_date: draft.firstDate,
      time_start: draft.isAllDay ? null : draft.startTime,
      time_end: draft.isAllDay ? null : draft.endTime,
    }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(readApiError(data, `Scheduling failed (${res.status})`).message);
  }
}
