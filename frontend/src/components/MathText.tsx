import { useMemo } from "react";
import { renderInlineMarkdown, renderMentorionMarkdown } from "../utils/markdown";

/**
 * Renders question text (prompt, option, answer, explanation, rubric) with
 * Mentorion Markdown: `$...$` / `$$...$$` KaTeX, `code`, fenced code blocks,
 * **bold**, *italic*, lists, links, [[wikilinks]].
 * Single-line text renders inline (`<span>`); multi-line text renders as a
 * compact block (`<div>`) via `renderMentorionMarkdown`.
 */
export function MathText({ text, className }: { text: string; className?: string }) {
  const isMultiline = text.includes("\n");
  const html = useMemo(
    () => (isMultiline ? renderMentorionMarkdown(text) : renderInlineMarkdown(text)),
    [isMultiline, text],
  );
  if (isMultiline) {
    return (
      <div
        className={`math-text math-text-block${className ? ` ${className}` : ""}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return (
    <span
      className={`math-text${className ? ` ${className}` : ""}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
