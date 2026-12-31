import { useState, type RefObject } from "react";
import { TableOfContents } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { jumpTo } from "../markdown-viewer/outline";
import { PhoneSheet } from "./PhoneSheet";

interface Entry {
  heading: HTMLElement;
  text: string;
  depth: number;
}

function readHeadings(article: HTMLElement | null): Entry[] {
  const headings = [...(article?.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? [])].filter((h) => h.textContent?.trim());
  const top = Math.min(...headings.map((h) => Number(h.tagName[1])));
  return headings.map((heading) => {
    // KaTeX keeps a second, hidden copy of each formula for screen readers.
    const copy = heading.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".katex-mathml").forEach((hidden) => hidden.remove());
    const { mdvNumber = "", mdvJoined } = heading.dataset;
    const gap = mdvNumber && mdvJoined === undefined ? " " : "";
    return { heading, text: mdvNumber + gap + copy.textContent!.trim(), depth: Number(heading.tagName[1]) - top };
  });
}

/** Contents of the note being read: a button for the top bar and the list it opens. The desktop uses `attachOutline`. */
export function PhoneOutline({ articleRef, lang }: { articleRef: RefObject<HTMLElement | null>; lang: MentorionLang }) {
  const title = lang === "zh-Hant" ? "目錄" : "Contents";
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [current, setCurrent] = useState(0);

  const open = () => {
    const found = readHeadings(articleRef.current);
    // The last heading above the upper third of the screen is the one being read.
    const passed = found.filter((e) => e.heading.getBoundingClientRect().top < window.innerHeight / 3).length;
    setCurrent(Math.max(0, passed - 1));
    setEntries(found);
  };

  return (
    <>
      <button type="button" onClick={open} aria-label={title} className="shrink-0 p-3 text-zinc-700">
        <TableOfContents size={19} />
      </button>
      <PhoneSheet open={entries !== null} onClose={() => setEntries(null)} title={title} lang={lang}>
        {entries?.length === 0 && (
          <p className="py-6 text-center text-sm text-zinc-500">{lang === "zh-Hant" ? "這篇筆記沒有標題" : "This note has no headings"}</p>
        )}
        <ol className="-mx-2">
          {entries?.map(({ heading, text, depth }, i) => (
            <li key={i}>
              <button
                type="button"
                ref={i === current ? (el) => el?.scrollIntoView({ block: "center" }) : undefined}
                aria-current={i === current ? "true" : undefined}
                onClick={() => {
                  setEntries(null);
                  jumpTo(heading);
                }}
                style={{ paddingLeft: `${0.75 + Math.min(depth, 4) * 1}rem` }}
                className={`flex min-h-11 w-full items-center rounded-lg py-2 pr-3 text-left leading-snug [overflow-wrap:anywhere] ${
                  depth === 0 ? "text-[15px] font-medium text-zinc-950" : "text-sm text-zinc-600"
                } ${i === current ? "bg-zinc-100 font-semibold text-zinc-950" : ""}`}
              >
                {text}
              </button>
            </li>
          ))}
        </ol>
      </PhoneSheet>
    </>
  );
}
