import katex from "katex";
import "katex/dist/katex.min.css";
import { findNote, type NoteIndex } from "./noteLinks";
import { VIEWER_LABELS } from "./viewerLabels";
import { katexMath, renderInlineMarkdown as renderInline, renderMarkdown, renderSummary, type RenderOptions } from "../markdown-viewer/render.ts";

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
  labels: VIEWER_LABELS,
  joinQuotes: true,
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

/** Question text. Pictures come from the folder of `noteId`, the note it is linked to; `choice` is text inside an answer button. */
export function renderQuestionMarkdown(text: string, noteId?: number, choice = false): string {
  const options: RenderOptions = {
    ...OPTIONS,
    cornerZoom: choice,
    resolveUrl: (url, kind) => (kind === "image" ? noteFileUrl(url, noteId) : undefined),
  };
  // A picture alone gets the full width and its caption.
  return /\n|^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(text)
    ? renderMarkdown(text, options)
    : renderInline(text, { ...options, renderMath: (tex) => renderMath(tex, false) });
}

/** One line for lists: pictures, tables and code become words. */
export const renderQuestionSummary = (text: string): string => renderSummary(text, OPTIONS);

/** `pendingImages` maps paths of pictures not saved yet to their data. `noteIndex` turns `[[note]]` into a link; the host opens it from `data-note-id`. Without it, links stay labels. */
export function renderMentorionMarkdown(
  source: string,
  noteId?: number,
  noteIndex?: NoteIndex,
  pendingImages?: ReadonlyMap<string, string>,
): string {
  return renderMarkdown(source, {
    ...OPTIONS,
    // Only notes: questions and help texts are too short to need it.
    numberHeadings: noteId !== undefined,
    resolveWikiLink: (link) => {
      const note = noteIndex && findNote(noteIndex, link.target);
      if (!note) return OPTIONS.resolveWikiLink!(link);
      return {
        label: link.alias || (link.section ? `${note.title} § ${link.section}` : note.title),
        href: "#",
        attributes: { class: "note-link", "data-note-id": String(note.id), "data-section": link.section },
      };
    },
    resolveUrl: (url, kind) => (kind === "image" ? (pendingImages?.get(url) ?? noteFileUrl(url, noteId)) : undefined),
  });
}
