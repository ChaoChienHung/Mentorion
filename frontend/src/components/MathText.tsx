import { useContext, useMemo } from "react";
import { renderQuestionMarkdown, renderQuestionSummary } from "../utils/markdown";
import { QuestionNoteContext } from "../utils/questionNote";

/**
 * Renders question text (prompt, option, answer, explanation, rubric) with the same Viewer as notes.
 * One line renders inline (`<span>`); several lines, or a picture alone, as a compact block (`<div>`).
 * Pictures need a `QuestionNoteContext` around it.
 */
export function MathText({ text, className, as = "full" }: {
  text: string;
  className?: string;
  /** `choice`: inside an answer button, so a picture can be picked. `summary`: one line for a closed list row. */
  as?: "full" | "choice" | "summary";
}) {
  const noteId = useContext(QuestionNoteContext);
  // Kept as one object: React writes the HTML again for a new one, which loads every picture again on each tick of the quiz timer.
  const content = useMemo(
    () => ({ __html: as === "summary" ? renderQuestionSummary(text) : renderQuestionMarkdown(text, noteId, as === "choice") }),
    [as, noteId, text],
  );
  const block = as !== "summary" && (text.includes("\n") || content.__html.startsWith("<figure"));
  const Tag = block ? "div" : "span";
  return (
    <Tag
      className={`math-text${block ? " math-text-block" : ""}${as === "choice" ? " math-text-choice" : ""}${className ? ` ${className}` : ""}`}
      dangerouslySetInnerHTML={content}
    />
  );
}
