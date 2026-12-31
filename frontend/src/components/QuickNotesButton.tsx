import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { NotebookPen } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { openQuickNotes } from "../utils/quickNotes";

/** Same corner everywhere; index.css lifts it only while a button is fixed at the bottom of that page. */
const PLACE = {
  page: "quick-notes-page z-40",
  /** Still under sheets and confirmations. */
  fullscreen: "quick-notes-fullscreen z-[62]",
};

/**
 * Phone only: opens quick notes over whatever is on the screen. Full-screen pages render their own copy, because they
 * cover the one of the page below. Goes away while scrolling down, so it does not sit on the text being read.
 */
export function QuickNotesButton({ lang, place }: { lang: MentorionLang; place: keyof typeof PLACE }) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const last = new WeakMap<object, number>();
    const onScroll = (e: Event) => {
      const box = e.target instanceof Element ? e.target : document.documentElement;
      const top = box.scrollTop;
      const moved = top - (last.get(box) ?? 0);
      if (Math.abs(moved) < 8) return;
      last.set(box, top);
      setHidden(moved > 0 && top > 40);
    };
    // Scrolling does not bubble; full-screen pages scroll in their own box.
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, []);

  return createPortal(
    <button
      type="button"
      onClick={openQuickNotes}
      aria-label={lang === "zh-Hant" ? "快速筆記" : "Quick Notes"}
      inert={hidden}
      className={`fixed right-4 flex size-12 items-center justify-center rounded-full bg-zinc-950 text-white shadow-lg shadow-zinc-950/25 transition-all duration-200 md:hidden ${
        PLACE[place]
      } ${hidden ? "translate-y-4 opacity-0" : ""}`}
    >
      <NotebookPen size={20} strokeWidth={1.75} />
    </button>,
    document.body,
  );
}
