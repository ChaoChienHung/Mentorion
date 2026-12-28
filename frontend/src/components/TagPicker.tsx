import { useId, useRef, useState } from "react";
import { X } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { tagLabel, useTagCatalog } from "../utils/tags";

interface TagPickerProps {
  value: string[];
  onChange: (tags: string[]) => void;
  lang: MentorionLang;
  ariaLabel?: string;
}

const SEPARATORS = /[,，、]/;

function slugify(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, "-").replace(/^-+|-+$/g, "");
}

/** Type to add tags; the first one is the main field. New tags are only possible without a fixed list. */
export function TagPicker({ value, onChange, lang, ariaLabel }: TagPickerProps) {
  const zh = lang === "zh-Hant";
  const { fixed, max_per_item: max, tags } = useTagCatalog();
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const full = value.length >= max;
  const query = draft.trim().replace(/^#+/, "").toLowerCase();

  const names = (id: string) => [id, ...Object.values(tags.find((t) => t.id === id)?.labels ?? {})];
  const options = tags.filter(
    (t) => !value.includes(t.id) && (!query || names(t.id).some((name) => name.toLowerCase().includes(query))),
  );
  const showList = open && !full && options.length > 0;
  const activeIndex = Math.min(active, options.length - 1);
  const unknown = fixed && !!query && options.length === 0;

  /** The tag a typed name stands for: a listed one by id or label, otherwise a new one if allowed. */
  const resolve = (raw: string): string | null => {
    const slug = slugify(raw);
    if (!slug) return null;
    const listed = tags.find((t) => names(t.id).some((name) => slugify(name) === slug));
    return listed?.id ?? (fixed ? null : slug);
  };

  const add = (ids: string[], rest = "") => {
    const next = [...new Set([...value, ...ids])].slice(0, max);
    if (next.length !== value.length) onChange(next);
    setDraft(rest);
    setActive(0);
  };

  const handleText = (text: string, composing: boolean) => {
    setOpen(true);
    setActive(0);
    if (composing || !SEPARATORS.test(text)) {
      setDraft(text);
      return;
    }
    const parts = text.split(SEPARATORS);
    const found = parts.map((part) => resolve(part));
    // A name that is not in the list stays in the field, so it can be corrected.
    add(
      found.filter((id): id is string => id !== null),
      parts.filter((part, i) => part.trim() && found[i] === null).join(" "),
    );
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const exact = query ? resolve(draft) : null;
      const listed = exact !== null && tags.some((t) => t.id === exact);
      if (listed) add([exact]);
      else if (showList && (query || active > 0)) add([options[activeIndex].id]);
      else if (exact) add([exact]);
    } else if (e.key === "Backspace" && !draft && value.length > 0) {
      onChange(value.slice(0, -1));
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length > 0) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      if (showList) setActive((activeIndex + step + options.length) % options.length);
      setOpen(true);
    } else if (e.key === "Escape" && showList) {
      e.stopPropagation();
      setOpen(false);
    }
  };

  const handleBlur = () => {
    setOpen(false);
    const id = resolve(draft);
    if (id) add([id]);
  };

  return (
    <div role="group" aria-label={ariaLabel ?? (zh ? "標籤" : "Tags")} className="relative min-w-0">
      <div
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          inputRef.current?.focus();
        }}
        className="flex flex-wrap items-center gap-1.5 min-h-10 px-2 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 focus-within:bg-white focus-within:border-zinc-900 cursor-text"
      >
        {value.map((id, position) => (
          <span
            key={id}
            className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg bg-zinc-950 text-xs font-medium text-white"
          >
            <span>{tagLabel(id, lang)}</span>
            {position === 0 && <span className="text-[10px] text-zinc-300">{zh ? "主要" : "main"}</span>}
            <button
              type="button"
              onClick={() => {
                onChange(value.filter((t) => t !== id));
                inputRef.current?.focus();
              }}
              aria-label={zh ? `移除${tagLabel(id, lang)}` : `Remove ${tagLabel(id, lang)}`}
              className="p-1 rounded text-zinc-400 hover:text-white cursor-pointer"
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={zh ? "新增標籤" : "Add a tag"}
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off"
          value={draft}
          readOnly={full}
          onChange={(e) => handleText(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
          onKeyDown={handleKeyDown}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={handleBlur}
          placeholder={full ? (zh ? `已選滿 ${max} 個` : `${max} selected`) : zh ? "輸入標籤…" : "Type a tag…"}
          className="min-w-24 flex-1 px-1 py-1 bg-transparent text-xs placeholder:text-zinc-400 focus:outline-none shadow-none!"
        />
      </div>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label={zh ? "建議標籤" : "Suggested tags"}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg"
        >
          {options.map((t, i) => (
            <li
              key={t.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === activeIndex}
              ref={i === activeIndex ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
              title={t.description || t.id}
              onClick={() => add([t.id])}
              className={`flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs cursor-pointer hover:bg-zinc-100 ${
                i === activeIndex ? "bg-zinc-100 text-zinc-950" : "text-zinc-700"
              }`}
            >
              <span className="font-medium">{tagLabel(t.id, lang)}</span>
              <span className="font-mono text-[10px] text-zinc-400">{t.note_count}</span>
            </li>
          ))}
        </ul>
      )}

      {unknown && (
        <p role="status" className="mt-1.5 text-[11px] text-rose-600">
          {zh ? "清單裡沒有這個標籤，標籤由同步來源（如 Nexus）管理。" : "Not in the tag list, which the synced source (e.g. Nexus) manages."}
        </p>
      )}
    </div>
  );
}
