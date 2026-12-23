import { useState } from "react";
import { Plus } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { tagLabel, useTagCatalog } from "../utils/tags";

interface TagPickerProps {
  value: string[];
  onChange: (tags: string[]) => void;
  lang: MentorionLang;
  ariaLabel?: string;
}

/** Pick up to three tags; the first one picked is the main field. Typing new tags is only possible without a fixed list. */
export function TagPicker({ value, onChange, lang, ariaLabel }: TagPickerProps) {
  const zh = lang === "zh-Hant";
  const { fixed, max_per_item: max, tags } = useTagCatalog();
  const [draft, setDraft] = useState("");
  const full = value.length >= max;
  const ids = [...new Set([...value, ...tags.map((t) => t.id)])];
  const description = new Map(tags.map((t) => [t.id, t.description]));

  const addDraft = () => {
    const tag = draft.trim().toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, "-").replace(/^-+|-+$/g, "");
    if (!tag || full) return;
    if (!value.includes(tag)) onChange([...value, tag]);
    setDraft("");
  };

  return (
    <div role="group" aria-label={ariaLabel ?? (zh ? "標籤" : "Tags")} className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {ids.map((id) => {
          const position = value.indexOf(id);
          const on = position >= 0;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              disabled={!on && full}
              title={description.get(id) || id}
              onClick={() => onChange(on ? value.filter((t) => t !== id) : [...value, id])}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                on
                  ? "bg-zinc-950 border-zinc-950 text-white"
                  : "bg-white border-zinc-200 text-zinc-700 hover:border-zinc-400"
              }`}
            >
              <span>{tagLabel(id, lang)}</span>
              {position === 0 && <span className="text-[10px] text-zinc-300">{zh ? "主要" : "main"}</span>}
            </button>
          );
        })}
      </div>
      {!fixed && (
        <div className="flex gap-1.5">
          <input
            type="text"
            value={draft}
            disabled={full}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                addDraft();
              }
            }}
            placeholder={zh ? "新增標籤，例如 machine-learning" : "New tag, e.g. machine-learning"}
            aria-label={zh ? "新增標籤" : "New tag"}
            className="min-w-0 flex-1 px-3 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs"
          />
          <button
            type="button"
            disabled={full || !draft.trim()}
            onClick={addDraft}
            aria-label={zh ? "加入標籤" : "Add tag"}
            className="px-2.5 rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 cursor-pointer"
          >
            <Plus size={13} />
          </button>
        </div>
      )}
      <p className="text-[11px] text-zinc-500">
        {zh ? `最多 ${max} 個，第一個選的是主要領域。` : `Up to ${max}; the first one is the main field.`}
      </p>
    </div>
  );
}
