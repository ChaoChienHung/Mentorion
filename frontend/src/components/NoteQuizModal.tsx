import { useMemo, useState } from "react";
import { X } from "lucide-react";
import type { Note } from "../types";
import type { MentorionLang } from "../i18n";
import { useQuizLayout } from "../hooks/useQuizLayout";
import { renderMentorionMarkdown } from "../utils/markdown";
import { QuickNotesButton } from "./QuickNotesButton";
import { FullscreenButton } from "./FullscreenButton";
import { LeaveQuizDialog } from "./LeaveQuizDialog";
import { ModalShell } from "./ModalShell";
import { NoteProse } from "./NoteProse";
import { QuizPanel, type QuizHudState } from "./QuizPanel";

interface NoteQuizModalProps {
  note: Note;
  lang: MentorionLang;
  onPracticeLogged?: () => Promise<void> | void;
  onClose: () => void;
}

/** Practice quiz of one note. Both panes stay mounted, so switching keeps answers and scroll positions. */
export function NoteQuizModal({ note, lang, onPracticeLogged, onClose }: NoteQuizModalProps) {
  const zh = lang === "zh-Hant";
  const { phone, fullscreen, split, setFullscreen, setSplit } = useQuizLayout();
  const [tab, setTab] = useState<"quiz" | "note">("quiz");
  const noteHtml = useMemo(() => renderMentorionMarkdown(note.content || "", note.id), [note.content, note.id]);

  const [hud, setHud] = useState<QuizHudState | null>(null);
  const [leaving, setLeaving] = useState(false);
  const unfinished = hud && !hud.sessionSubmitted ? hud.answeredCount : 0;
  const requestClose = () => (unfinished > 0 ? setLeaving(true) : onClose());

  const tabClass = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
      active ? "bg-zinc-950 text-white" : "text-zinc-600 hover:text-zinc-950"
    }`;
  const showTab = (next: "quiz" | "note") => {
    setTab(next);
    setSplit(false);
  };

  return (
    <>
    <ModalShell
      open
      tier="base"
      closeOnBackdrop={!fullscreen}
      onClose={() => (fullscreen && !phone ? setFullscreen(false) : requestClose())}
      backdropClassName={fullscreen ? "fixed inset-0 z-[60] flex bg-white" : undefined}
    >
      <div
        className={`w-full flex flex-col bg-white text-left ${
          fullscreen ? "h-full" : "max-w-3xl max-h-[90dvh] rounded-2xl border border-zinc-200 shadow-2xl overflow-hidden"
        }`}
      >
        <div className="flex items-center gap-3 px-4 max-md:gap-1 max-md:pl-1.5 sm:px-6 py-2.5 max-md:bg-white border-b border-zinc-200 bg-zinc-50 max-md:pt-[max(0.625rem,env(safe-area-inset-top))]">
          {phone && (
            <button type="button" onClick={requestClose} aria-label={zh ? "關閉" : "Close"} className="shrink-0 p-2.5 text-zinc-700">
              <X size={20} />
            </button>
          )}
          <div className="inline-flex shrink-0 items-center p-0.5 rounded-xl bg-zinc-200/75 border border-zinc-200">
            <button type="button" aria-pressed={!split && tab === "quiz"} onClick={() => showTab("quiz")} className={tabClass(!split && tab === "quiz")}>
              {zh ? "測驗" : "Quiz"}
            </button>
            <button type="button" aria-pressed={!split && tab === "note"} onClick={() => showTab("note")} className={tabClass(!split && tab === "note")}>
              {zh ? "筆記" : "Note"}
            </button>
            <button
              type="button"
              aria-pressed={split}
              onClick={() => {
                setTab("quiz");
                setSplit(true);
              }}
              className={`hidden lg:block ${tabClass(split)}`}
            >
              {zh ? "並排" : "Side by side"}
            </button>
          </div>
          <span className="min-w-0 flex-1 truncate text-xs text-zinc-500 max-md:ml-2">{note.title}</span>
          <FullscreenButton fullscreen={fullscreen} onChange={setFullscreen} lang={lang} />
        </div>

        {phone && <QuickNotesButton lang={lang} place="fullscreen" />}
        <div className="flex flex-1 min-h-0">
          <div className={tab === "quiz" ? "flex-1 min-w-0 overflow-y-auto overflow-x-hidden md:p-6" : "hidden"}>
            <div className="mx-auto max-w-3xl max-md:p-4 max-md:pb-0">
              <QuizPanel
                note={note}
                lang={lang}
                standalone
                mode="practice"
                timerPaused={tab === "note"}
                onPracticeLogged={onPracticeLogged}
                onStatsChanged={onPracticeLogged}
                onHudStateChange={setHud}
                onClose={requestClose}
              />
            </div>
          </div>
          <div
            className={
              split
                ? "hidden lg:block flex-1 min-w-0 overflow-y-auto border-l border-zinc-200 p-8"
                : tab === "note"
                  ? "flex-1 min-w-0 overflow-y-auto px-6 py-6"
                  : "hidden"
            }
          >
            <NoteProse noteId={note.id} html={noteHtml} lang={lang} className="mx-auto max-w-3xl" />
          </div>
        </div>
      </div>
    </ModalShell>
    <LeaveQuizDialog open={leaving} answered={unfinished} lang={lang} onLeave={onClose} onStay={() => {
        setLeaving(false);
        if (!split) setTab("quiz");
      }} />
    </>
  );
}
