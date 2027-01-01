import { createContext } from "react";
import type { QuizQuestion } from "../types";

/** The note whose folder holds the pictures of the question text inside. */
export const QuestionNoteContext = createContext<number | undefined>(undefined);

/** The first linked note; the backend looks in the other linked notes when a picture is not there. */
export const questionNoteId = (q: QuizQuestion): number | undefined => q.note_ids?.[0] ?? q.owner_note_id ?? undefined;
