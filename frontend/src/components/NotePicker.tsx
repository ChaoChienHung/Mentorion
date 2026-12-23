import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { Note, Task } from "../types";
import {
  buildTagFilterOptions,
  matchesSelectedTags,
  resolveSelectedTags,
  tagSearchText,
  tagText,
} from "../utils/tags";
import { TagFilterDropdown } from "./TagFilterDropdown";

/** Rows drawn at once; the rest are reached by typing or filtering. */
const MAX_ROWS = 50;

interface NotePickerProps {
  notes: Note[];
  tasks: Task[];
  lang: MentorionLang;
  value: number | null;
  onChange: (noteId: number | null) => void;
}

/** Pick one note by typing (title or tag, words in any order) and filtering by tag. */
export function NotePicker({ notes, tasks, lang, value, onChange }: NotePickerProps) {
  const zh = lang === "zh-Hant";
  const [query, setQuery] = useState("");
  const [rawTags, setRawTags] = useState<string[] | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const tagOptions = useMemo(() => buildTagFilterOptions(notes), [notes]);
  const activeTags = useMemo(() => resolveSelectedTags(rawTags, tagOptions), [rawTags, tagOptions]);

  const pendingDates = useMemo(() => {
    const map = new Map<number, string>();
    for (const tk of tasks) {
      if (!tk.is_completed && !tk.is_archived && tk.type !== "practice") {
        map.set(tk.note_id, tk.scheduled_date);
      }
    }
    return map;
  }, [tasks]);

  const matches = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return notes
      .filter((n) => {
        if (!matchesSelectedTags(n.tags, activeTags)) return false;
        const haystack = `${n.title.toLowerCase()} ${tagSearchText(n.tags, lang)}`;
        return words.every((w) => haystack.includes(w));
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [notes, query, activeTags, lang]);
  const rows = matches.slice(0, MAX_ROWS);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const selected = notes.find((n) => n.id === value);
  if (selected) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-zinc-900 bg-white">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-zinc-950 break-words">{selected.title}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5 truncate">{tagText(selected.tags, lang)}</div>
        </div>
        <button
          type="button"
          onClick={() => {
            onChange(null);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          className="shrink-0 px-3 py-1.5 rounded-lg border border-zinc-200 hover:border-zinc-900 text-xs font-medium text-zinc-700 cursor-pointer"
        >
          {zh ? "更換" : "Change"}
        </button>
      </div>
    );
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // Enter that confirms Chinese input
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((i) => Math.max(0, Math.min(rows.length - 1, i + step)));
    } else if (e.key === "Enter") {
      e.preventDefault(); // never submits the surrounding form
      const note = rows[activeIndex];
      if (note) onChange(note.id);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1 min-w-0">
          <Search
            size={14}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded
            aria-controls="note-picker-list"
            aria-activedescendant={rows[activeIndex] ? `note-picker-${rows[activeIndex].id}` : undefined}
            aria-label={zh ? "搜尋筆記" : "Search notes"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={zh ? "輸入標題或標籤..." : "Type a title or tag..."}
            className="w-full h-[38px] pl-9 pr-4 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm"
          />
        </div>
        <TagFilterDropdown
          options={tagOptions}
          selectedKeys={activeTags}
          onChange={(next) => {
            setRawTags(next);
            setActiveIndex(0);
          }}
          lang={lang}
          className="sm:w-48"
        />
      </div>

      <div
        ref={listRef}
        id="note-picker-list"
        role="listbox"
        aria-label={zh ? "筆記" : "Notes"}
        className="max-h-72 overflow-y-auto overscroll-contain mentorion-scroll-list rounded-xl border border-zinc-200 p-1.5 space-y-0.5"
      >
        {rows.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-400">
            {zh ? "沒有符合的筆記" : "No matching notes"}
          </p>
        ) : (
          rows.map((n, index) => (
            <button
              key={n.id}
              id={`note-picker-${n.id}`}
              data-index={index}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              tabIndex={-1}
              onClick={() => onChange(n.id)}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left cursor-pointer transition-colors ${
                index === activeIndex ? "bg-zinc-100" : "hover:bg-zinc-50"
              }`}
            >
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-zinc-900 truncate">{n.title}</span>
                <span className="block text-[11px] text-zinc-500 truncate">{tagText(n.tags, lang)}</span>
              </span>
              {pendingDates.has(n.id) && (
                <span className="shrink-0 text-[10.5px] font-mono text-zinc-500">
                  {zh ? "已排" : "Due"} {pendingDates.get(n.id)}
                </span>
              )}
            </button>
          ))
        )}
      </div>
      <p className="text-[11px] text-zinc-400">
        {matches.length > rows.length
          ? zh
            ? `符合 ${matches.length} 篇，顯示前 ${rows.length} 篇；再輸入幾個字可縮小範圍`
            : `${matches.length} matches, showing ${rows.length}; type more to narrow down`
          : zh
            ? `符合 ${matches.length} 篇`
            : `${matches.length} match(es)`}
      </p>
    </div>
  );
}
