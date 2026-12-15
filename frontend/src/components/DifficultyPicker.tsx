import type { MentorionLang } from "../i18n";
import { DIFFICULTY_STARS, toggleDifficultyStar, type DifficultyStar } from "../utils/questionMeta";

interface DifficultyPickerProps {
  lang: MentorionLang;
  value: DifficultyStar[];
  onChange: (next: DifficultyStar[]) => void;
}

/** Shared monochrome multi-select difficulty pill bar (`Any` or 1★–5★ subset). */
export function DifficultyPicker({ lang, value, onChange }: DifficultyPickerProps) {
  const zh = lang === "zh-Hant";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs font-semibold tracking-wide text-zinc-500 mr-1">
        {zh ? "難度" : "Difficulty"}
      </span>
      <button
        type="button"
        aria-pressed={value.length === 0}
        onClick={() => onChange([])}
        className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
          value.length === 0
            ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
            : "bg-white text-zinc-600 border-zinc-200/80 hover:border-zinc-300 hover:bg-zinc-50"
        }`}
      >
        {zh ? "不限" : "Any"}
      </button>
      {DIFFICULTY_STARS.map((star) => {
        const active = value.includes(star);
        return (
          <button
            key={star}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(toggleDifficultyStar(value, star))}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
              active
                ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                : "bg-white text-zinc-600 border-zinc-200/80 hover:border-zinc-300 hover:bg-zinc-50"
            }`}
          >
            {star}★
          </button>
        );
      })}
    </div>
  );
}
