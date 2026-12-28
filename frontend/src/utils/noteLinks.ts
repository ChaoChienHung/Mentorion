import type { Note } from "../types";

/** Notes by id (`doc.*`, `mentorion.*`) and by title, for `[[id]]` and `[[title]]`. */
export type NoteIndex = Map<string, Note>;

const key = (name: string) => name.trim().toLowerCase();

export function buildNoteIndex(notes: Note[]): NoteIndex {
  const index: NoteIndex = new Map();
  for (const note of notes) {
    if (note.title && !index.has(key(note.title))) index.set(key(note.title), note);
  }
  // Ids are unique and titles are not, so an id wins.
  for (const note of notes) if (note.source_doc_id) index.set(key(note.source_doc_id), note);
  return index;
}

export const findNote = (index: NoteIndex, target: string): Note | undefined => index.get(key(target));

/** Notes whose text links to `note`. */
export function notesLinkingTo(note: Note, notes: Note[], index: NoteIndex): Note[] {
  return notes.filter(
    (other) =>
      other.id !== note.id &&
      [...(other.content || "").matchAll(/\[\[([^[\]|#\n]+)/g)].some((m) => findNote(index, m[1])?.id === note.id),
  );
}
