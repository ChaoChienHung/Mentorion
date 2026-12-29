import { useImperativeHandle, useMemo, useRef, type MouseEventHandler, type Ref } from "react";
import { useNoteHighlights } from "../hooks/useNoteHighlights";
import type { MentorionLang } from "../i18n";

interface NoteProseProps {
  noteId: number;
  /** From `renderMentorionMarkdown`. */
  html: string;
  lang: MentorionLang;
  className?: string;
  ref?: Ref<HTMLDivElement>;
  onClick?: MouseEventHandler<HTMLDivElement>;
}

/** The body of a note, wherever it is read. Selected text can be highlighted. */
export function NoteProse({ noteId, html, lang, className = "max-w-none", ref, onClick }: NoteProseProps) {
  const zh = lang === "zh-Hant";
  const prose = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => prose.current as HTMLDivElement);
  // React writes the HTML again whenever this object is a new one, which would wipe the marks.
  const content = useMemo(() => ({ __html: html }), [html]);
  const { lost, remove } = useNoteHighlights(prose, noteId, html, lang);

  if (!html) {
    return (
      <div className={`editorial-prose ${className}`}>
        <p style={{ color: "var(--ed-text-muted)" }}>{zh ? "此筆記尚無內文。" : "No content yet."}</p>
      </div>
    );
  }
  return (
    <>
      <div ref={prose} onClick={onClick} className={`editorial-prose ${className}`} dangerouslySetInnerHTML={content} />
      {lost.length > 0 && (
        <details className="mt-8 text-xs text-zinc-500">
          <summary className="cursor-pointer">
            {zh ? `${lost.length} 個標記在內文裡找不到了` : `${lost.length} highlights no longer match the text`}
          </summary>
          <ul className="mt-2 space-y-2">
            {lost.map((h) => (
              <li key={h.id} className="flex items-start justify-between gap-3">
                <span className="min-w-0 break-words text-zinc-800">{h.quote}</span>
                <button type="button" onClick={() => remove(h.id)} className="shrink-0 cursor-pointer text-zinc-500 hover:text-zinc-950">
                  {zh ? "刪除" : "Delete"}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
