/**
 * Quick notes on a device with offline use on (docs/specs/phone-access-spec.md §3, §5). A note is named by when it was
 * created, to the microsecond, because a note written here has no id until the computer stores it. The id shown to the
 * page is that time as a negative number, so it stays the same before and after a sync and never equals a real one.
 */
export interface QuickNote {
  id: number;
  title: string;
  content: string;
  pinned: boolean;
  /** UTC without an offset, like the backend's. */
  created_at: string;
  updated_at: string;
}

type SaveOp = {
  kind: "quick_note_save";
  created_at: string;
  updated_at: string;
  title: string;
  content: string;
  pinned: boolean;
  /** The text the edit started from; `null` for a new note. */
  base_content: string | null;
};
export type QuickNoteOp =
  | SaveOp
  | { kind: "quick_note_pin"; created_at: string; pinned: boolean }
  | { kind: "quick_note_delete"; created_at: string; title: string; base_content: string };

const idOf = (createdAt: string) => {
  const micros = (createdAt.split(".")[1] ?? "").slice(0, 6).padEnd(6, "0");
  return -(Date.parse(`${createdAt.slice(0, 19)}Z`) * 1000 + Number(micros));
};

/** The clock has milliseconds; the rest is random, so notes made at once or on two devices differ. */
const utcNow = () =>
  new Date().toISOString().slice(0, -1) + String(Math.floor(Math.random() * 1000)).padStart(3, "0");

const fromSave = ({ title, content, pinned, created_at, updated_at }: SaveOp): QuickNote => ({
  id: idOf(created_at),
  title,
  content,
  pinned,
  created_at,
  updated_at,
});

/** The computer's notes with what was done here since. */
export function applyQuickNoteOps(stored: QuickNote[], ops: { kind: string }[]): QuickNote[] {
  const notes = new Map(stored.map((n) => [n.created_at, { ...n, id: idOf(n.created_at) }]));
  for (const op of ops as (QuickNoteOp | { kind: "" })[]) {
    if (op.kind === "quick_note_save") notes.set(op.created_at, fromSave(op));
    else if (op.kind === "quick_note_delete") notes.delete(op.created_at);
    else if (op.kind === "quick_note_pin") {
      const note = notes.get(op.created_at);
      if (note) notes.set(op.created_at, { ...note, pinned: op.pinned });
    }
  }
  return [...notes.values()];
}

/** A new note, or `note` with the fields sent in `body`. */
export function savedNote(note: QuickNote | undefined, body: Partial<QuickNote>): { op: SaveOp; note: QuickNote } {
  const now = utcNow();
  const op: SaveOp = {
    kind: "quick_note_save",
    created_at: note?.created_at ?? now,
    updated_at: now,
    title: (body.title ?? note?.title ?? "").trim().slice(0, 200),
    content: body.content ?? note?.content ?? "",
    pinned: body.pinned ?? note?.pinned ?? false,
    base_content: note?.content ?? null,
  };
  return { op, note: fromSave(op) };
}
