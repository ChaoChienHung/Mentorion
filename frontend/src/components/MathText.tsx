import { useMemo } from "react";
import { renderInlineMarkdown } from "../utils/markdown";

/**
 * One line of question text (prompt, option, answer, explanation) with inline
 * Mentorion Markdown: `$...$` KaTeX, `code`, **bold**, *italic*, links, [[wikilinks]].
 * The renderer escapes HTML before inserting its own markup, so raw text is safe here.
 */
export function MathText({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => renderInlineMarkdown(text), [text]);
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
