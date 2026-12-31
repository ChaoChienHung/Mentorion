import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { MentorionLang } from "../i18n";

export interface QuizProgressItem {
  index: number; // 0-based question index
  status: "unanswered" | "correct" | "wrong";
}

interface QuizProgressNavProps {
  answeredCount: number;
  totalCount: number;
  items: QuizProgressItem[];
  onJump: (index: number) => void;
  lang?: MentorionLang;
  variant?: "external" | "inline";
}

type FilterTab = "all" | "answered" | "unanswered";

/**
 * Clickable quiz progress pill (`answered / total`) with a dropdown grid showing
 * answered (correct/wrong) and unanswered questions for one-click jumping.
 */
export function QuizProgressNav({
  answeredCount,
  totalCount,
  items,
  onJump,
  lang = "zh-Hant",
  variant = "external",
}: QuizProgressNavProps) {
  const zh = lang === "zh-Hant";
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterTab>("all");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const unansweredCount = Math.max(0, totalCount - answeredCount);

  const filteredItems = useMemo(() => {
    if (filter === "answered") {
      return items.filter((item) => item.status !== "unanswered");
    }
    if (filter === "unanswered") {
      return items.filter((item) => item.status === "unanswered");
    }
    return items;
  }, [items, filter]);

  const triggerClass =
    variant === "external"
      ? `inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border text-[11px] font-mono font-medium cursor-pointer transition-colors ${
          open
            ? "border-zinc-900 text-zinc-950"
            : "border-zinc-200 hover:border-zinc-400 text-zinc-700"
        }`
      : `inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs font-mono font-medium cursor-pointer transition-colors ${
          open
            ? "border-zinc-900 bg-white text-zinc-950"
            : "border-zinc-200/80 bg-zinc-100 hover:border-zinc-400 text-zinc-700"
        }`;

  return (
    <div ref={containerRef} className="md:relative">
      <button
        type="button"
        onClick={() => totalCount > 0 && setOpen((prev) => !prev)}
        disabled={totalCount === 0}
        aria-expanded={open}
        title={zh ? "點擊查看作答進度並跳轉題目" : "Click to view progress & jump to a question"}
        className={triggerClass}
      >
        <span>
          {answeredCount} / {totalCount}
        </span>
        <ChevronDown
          size={11}
          className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && totalCount > 0 && (
        <div className="absolute top-full mt-2 z-30 max-md:inset-x-3 md:left-1/2 md:-translate-x-1/2 md:w-[320px] rounded-xl border border-zinc-200 bg-white shadow-xl p-3 space-y-2.5 text-left">
          {/* Filter tab strip */}
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-100 border border-zinc-200/70">
            {(
              [
                {
                  key: "all" as const,
                  label: zh ? `全部 (${totalCount})` : `All (${totalCount})`,
                },
                {
                  key: "answered" as const,
                  label: zh ? `已作答 (${answeredCount})` : `Done (${answeredCount})`,
                },
                {
                  key: "unanswered" as const,
                  label: zh ? `未作答 (${unansweredCount})` : `Left (${unansweredCount})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`px-1.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer truncate ${
                  filter === tab.key
                    ? "bg-zinc-950 text-white shadow-xs"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Numbered question grid */}
          {filteredItems.length > 0 ? (
            <div className="grid grid-cols-6 gap-1.5 max-h-52 overflow-y-auto pt-0.5">
              {filteredItems.map((item) => {
                const tileStyle =
                  item.status === "correct"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:border-emerald-600"
                    : item.status === "wrong"
                      ? "border-rose-300 bg-rose-50 text-rose-700 hover:border-rose-600"
                      : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-900 hover:text-zinc-950";
                const statusText =
                  item.status === "correct"
                    ? zh
                      ? "答對"
                      : "Correct"
                    : item.status === "wrong"
                      ? zh
                        ? "答錯"
                        : "Wrong"
                      : zh
                        ? "未作答"
                        : "Unanswered";
                return (
                  <button
                    key={item.index}
                    type="button"
                    onClick={() => {
                      onJump(item.index);
                      setOpen(false);
                    }}
                    title={`#${item.index + 1} · ${statusText}`}
                    className={`h-8 max-md:h-10 rounded-lg border font-mono text-xs font-medium cursor-pointer transition-colors flex items-center justify-center ${tileStyle}`}
                  >
                    {item.index + 1}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="py-5 text-center text-xs text-zinc-400">
              {filter === "unanswered"
                ? zh
                  ? "全部題目都已作答"
                  : "All questions answered"
                : zh
                  ? "尚未作答任何題目"
                  : "No questions answered yet"}
            </div>
          )}

          {/* Legend */}
          <div className="flex items-center justify-between pt-2 border-t border-zinc-100 text-[10.5px] text-zinc-500">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{zh ? "答對" : "Correct"}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                <span>{zh ? "答錯" : "Wrong"}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-zinc-300" />
                <span>{zh ? "未作答" : "Unanswered"}</span>
              </span>
            </div>
            <span className="font-mono text-zinc-400">{zh ? "點擊跳題" : "Jump"}</span>
          </div>
        </div>
      )}
    </div>
  );
}
