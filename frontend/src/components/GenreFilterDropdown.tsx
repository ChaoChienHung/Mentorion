import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import type { MentorionLang } from "../i18n";

interface GenreFilterDropdownProps {
  availableGenres: string[];
  selectedGenres: string[];
  lang: MentorionLang;
  onChange: (nextGenres: string[]) => void;
}

export function GenreFilterDropdown({
  availableGenres,
  selectedGenres,
  lang,
  onChange,
}: GenreFilterDropdownProps) {
  const zh = lang === "zh-Hant";
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const toggleGenre = (genre: string) => {
    if (selectedGenres.includes(genre)) {
      onChange(selectedGenres.filter((g) => g !== genre));
    } else {
      onChange([...selectedGenres, genre]);
    }
  };

  const triggerLabel =
    selectedGenres.length === 0
      ? zh
        ? "全部領域"
        : "All Genres"
      : selectedGenres.length === 1
        ? selectedGenres[0]
        : zh
          ? `已選 ${selectedGenres.length} 個領域`
          : `${selectedGenres.length} Genres`;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50/70 shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-xs font-medium text-zinc-900 transition-all cursor-pointer"
        >
          <span>{triggerLabel}</span>
          <ChevronDown
            size={14}
            className={`text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>

        {open && (
          <div className="absolute right-0 mt-2 w-60 mentorion-popover-enter rounded-2xl border border-zinc-200/80 bg-white/98 backdrop-blur-sm shadow-[0_16px_40px_-12px_rgba(15,23,42,0.14)] py-1.5 z-40">
            <button
              type="button"
              onClick={() => onChange([])}
              className={`w-full flex items-center justify-between px-3.5 py-2 text-xs transition-colors cursor-pointer ${
                selectedGenres.length === 0
                  ? "bg-zinc-900 text-white font-medium"
                  : "text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <span>{zh ? "全部" : "All"}</span>
              {selectedGenres.length === 0 && <Check size={13} />}
            </button>

            <div className="my-1 border-t border-zinc-100" />

            {availableGenres.length === 0 ? (
              <div className="px-3.5 py-2 text-xs text-zinc-400">
                {zh ? "尚無分類領域" : "No genres yet"}
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto">
                {availableGenres.map((genre) => {
                  const active = selectedGenres.includes(genre);
                  return (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => toggleGenre(genre)}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs text-left text-zinc-800 hover:bg-zinc-50 transition-colors cursor-pointer"
                    >
                      <span className="truncate">{genre}</span>
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                          active
                            ? "bg-zinc-950 border-zinc-950 text-white"
                            : "bg-white border-zinc-300"
                        }`}
                      >
                        {active && <Check size={11} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {selectedGenres.map((genre) => (
        <button
          key={genre}
          type="button"
          onClick={() => toggleGenre(genre)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 text-white text-[11px] font-medium hover:bg-zinc-800 cursor-pointer"
          title={zh ? "取消選取" : "Remove filter"}
        >
          <span>{genre}</span>
          <X size={11} />
        </button>
      ))}
    </div>
  );
}
