import katex from "katex";
import "katex/dist/katex.min.css";
import { katexMath, renderInlineMarkdown as renderInline, renderMarkdown, type RenderOptions } from "../markdown-viewer/render.ts";

// A fill-in blank (`___`) inside math is invalid LaTeX (`_` is a subscript, and not allowed in \text{}),
// so KaTeX would report an error. Draw it as an underlined gap instead.
const MATH_BLANK = "\\underline{\\hspace{2.5em}}";
function mathBlanks(expr: string): string {
  return expr
    .replace(/\\(?:text|textrm|mathrm|textit)\{\s*_{3,}\s*\}/g, MATH_BLANK)
    .replace(/_{3,}/g, MATH_BLANK);
}

const renderMath = katexMath(katex, mathBlanks);

const WIKI_CHIP = "inline-block px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-800 text-[0.9em] font-medium";

const OPTIONS: RenderOptions = {
  renderMath,
  breaks: true,
  letterListsUnderNumberedHeadings: true,
  // Nexus [[concept.foo_bar]] / [[doc.foo_bar]] and Obsidian [[Target|Alias]]: a label, not a link.
  resolveWikiLink: ({ target, section, alias }) => {
    const name = target
      .replace(/^(concept|doc)\./, "")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
    return { label: alias || (section ? `${name} § ${section}` : name), attributes: { class: WIKI_CHIP } };
  },
};

/** Pictures next to a note's Markdown file are read through the API; `noteId` says which note. */
function noteFileUrl(url: string, noteId: number | undefined): string | undefined {
  if (noteId === undefined || /^(?:[a-z][a-z0-9+.-]*:|[/\\#])/i.test(url)) return undefined;
  const path = url.replace(/^\.\//, "").replace(/[?#].*$/, "");
  return `/api/library/notes/${noteId}/files/${path
    .split("/")
    .map((part) => {
      try {
        return encodeURIComponent(decodeURIComponent(part));
      } catch {
        return encodeURIComponent(part);
      }
    })
    .join("/")}`;
}

export function renderMentorionMarkdown(source: string, noteId?: number): string {
  return renderMarkdown(source, {
    ...OPTIONS,
    resolveUrl: (url, kind) => (kind === "image" ? noteFileUrl(url, noteId) : undefined),
  });
}

/** One line of text (question, option, answer) without a surrounding paragraph. */
export function renderInlineMarkdown(text: string): string {
  return renderInline(text, { ...OPTIONS, renderMath: (tex) => renderMath(tex, false) });
}
