import { useMemo, useState } from "react";
import { Check, Loader2, Search, X } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { Note } from "../types";
import { getCategorySuffix } from "../utils/category";
import { ModalShell } from "./ModalShell";

export type LinkMode = "set" | "add" | "remove";

interface QuestionLinkPickerModalProps {
  open: boolean;
  notes: Note[];
  lang: MentorionLang;
  /** Questions affected; only used for the title. */
  questionCount: number;
  initialNoteIds?: number[];
  /** Batch edits can add/remove; a single question edit only sets links. */
  allowModes?: boolean;
  saving?: boolean;
  onSubmit: (noteIds: number[], mode: LinkMode) => void;
  onClose: () => void;
}

/** Pick 0..N notes to link questions to (set), or to add/remove for many questions at once. */
export function QuestionLinkPickerModal({
  open,
  notes,
  lang,
  questionCount,
  initialNoteIds = [],
  allowModes = false,
  saving = false,
  onSubmit,
  onClose,
}: QuestionLinkPickerModalProps) {
  const zh = lang === "zh-Hant";
  const [picked, setPicked] = useState<number[]>(initialNoteIds);
  const [mode, setMode] = useState<LinkMode>(allowModes ? "add" : "set");
  const [query, setQuery] = useState("");

  const visibleNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? notes.filter((n) => n.title.toLowerCase().includes(q) || (n.category || "").toLowerCase().includes(q))
      : notes;
    return [...list].sort((a, b) => {
      const ap = picked.includes(a.id) ? 0 : 1;
      const bp = picked.includes(b.id) ? 0 : 1;
      return ap - bp || a.title.localeCompare(b.title);
    });
  }, [notes, query, picked]);

  const toggle = (id: number) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const modeLabels: Record<LinkMode, string> = {
    add: zh ? "加入連結" : "Add links",
    remove: zh ? "移除連結" : "Remove links",
    set: zh ? "改為只連結這些" : "Replace links",
  };
  const submitDisabled = saving || (mode !== "set" && picked.length === 0);

  return (
    <ModalShell open={open} onClose={onClose} tier="nested" dismissDisabled={saving}>
      <div className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4">
          <div>
            <h3 className="text-base font-bold font-display text-zinc-950">
              {zh ? "連結到筆記" : "Link to Notes"}
            </h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {zh ? `套用到 ${questionCount} 題` : `Applies to ${questionCount} question(s)`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
            aria-label={zh ? "關閉" : "Close"}
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-5 pt-4 space-y-3">
          {allowModes && (
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-zinc-100/90 p-1">
              {(["add", "remove", "set"] as LinkMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  aria-pressed={mode === m}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                    mode === m
                      ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                      : "text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  {modeLabels[m]}
                </button>
              ))}
            </div>
          )}
          <div className="relative">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={zh ? "搜尋筆記標題或分類..." : "Search notes..."}
              className="w-full h-[38px] pl-9 pr-4 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-1.5 min-h-[160px]">
          {visibleNotes.length === 0 ? (
            <p className="text-xs text-zinc-400 text-center py-8">{zh ? "沒有符合的筆記" : "No matching notes"}</p>
          ) : (
            visibleNotes.map((n) => {
              const on = picked.includes(n.id);
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => toggle(n.id)}
                  aria-pressed={on}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                    on ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-200 bg-white hover:border-zinc-400"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{n.title}</div>
                    <div className={`text-[10.5px] font-mono truncate ${on ? "text-zinc-300" : "text-zinc-500"}`} title={n.category}>
                      {getCategorySuffix(n.category)}
                    </div>
                  </div>
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      on ? "bg-white text-zinc-950 border-white" : "border-zinc-300 bg-zinc-50"
                    }`}
                  >
                    {on && <Check size={11} strokeWidth={2.5} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 px-5 py-3.5">
          <span className="text-[11px] text-zinc-500">
            {mode === "set" && picked.length === 0
              ? zh
                ? "不選任何筆記＝設為未連結（題目保留）"
                : "No notes = unlinked (question is kept)"
              : zh
                ? `已選 ${picked.length} 篇`
                : `${picked.length} selected`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-3.5 py-2 rounded-xl border border-zinc-200 text-xs font-medium text-zinc-600 hover:bg-zinc-100 cursor-pointer"
            >
              {zh ? "取消" : "Cancel"}
            </button>
            <button
              type="button"
              disabled={submitDisabled}
              onClick={() => onSubmit(picked, mode)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              <span>{allowModes ? modeLabels[mode] : zh ? "儲存連結" : "Save Links"}</span>
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
