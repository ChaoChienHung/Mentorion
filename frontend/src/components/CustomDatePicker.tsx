import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { toLocalDateStr } from "../utils/date";

export interface CustomDatePickerProps {
  value: string;
  onChange: (isoDate: string) => void;
  lang?: MentorionLang;
  id?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  variant?: "default" | "compact" | "inline";
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
}

const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTHS_SHORT_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];
const WEEKDAYS_EN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const POPOVER_WIDTH = 292;

function parseLocalDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

interface GridCell {
  iso: string;
  day: number;
  inCurrentMonth: boolean;
}

function buildMonthGrid(year: number, month: number): GridCell[] {
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const startOffset = -firstDayOfWeek;
  const cells: GridCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(year, month, 1 + startOffset + i);
    cells.push({
      iso: toLocalDateStr(cellDate),
      day: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === month && cellDate.getFullYear() === year,
    });
  }
  return cells;
}

export function CustomDatePicker({
  value,
  onChange,
  lang = "zh-Hant",
  id,
  min,
  max,
  disabled = false,
  variant = "default",
  placeholder,
  ariaLabel,
  title,
}: CustomDatePickerProps) {
  const zh = lang === "zh-Hant";
  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"days" | "months">("days");
  const initialRefDate = parseLocalDate(value) ?? new Date();
  const [viewYear, setViewYear] = useState<number>(initialRefDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(initialRefDate.getMonth());
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const isDateDisabled = useCallback(
    (iso: string) => Boolean((min && iso < min) || (max && iso > max)),
    [min, max],
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const height = popoverRef.current?.offsetHeight || 336;
    const margin = 12;
    const gap = 8;

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;

    let top = rect.bottom + gap;
    if (rect.bottom + gap + height > window.innerHeight - margin && spaceAbove > spaceBelow) {
      top = rect.top - height - gap;
    }
    const maxTop = Math.max(margin, window.innerHeight - height - margin);
    top = Math.min(Math.max(margin, top), maxTop);

    const maxLeft = Math.max(margin, window.innerWidth - POPOVER_WIDTH - margin);
    const left = Math.max(margin, Math.min(rect.left, maxLeft));

    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open || disabled) return;
    updatePosition();
    const handleReposition = () => updatePosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, disabled, viewMode, viewYear, viewMonth, updatePosition]);

  useEffect(() => {
    if (!open || disabled) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, disabled]);

  const handleToggle = () => {
    if (disabled) return;
    if (!open) {
      const baseDate = parseLocalDate(value) ?? new Date();
      setViewYear(baseDate.getFullYear());
      setViewMonth(baseDate.getMonth());
      setViewMode("days");
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  const handleStep = (delta: -1 | 1) => {
    if (viewMode === "months") {
      setViewYear((y) => y + delta);
      return;
    }
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const handleSelectDate = (iso: string) => {
    if (isDateDisabled(iso)) return;
    onChange(iso);
    setOpen(false);
  };

  const parsedValue = useMemo(() => {
    const d = parseLocalDate(value);
    if (!d) return null;
    return {
      yyyy: String(d.getFullYear()),
      mm: String(d.getMonth() + 1).padStart(2, "0"),
      dd: String(d.getDate()).padStart(2, "0"),
    };
  }, [value]);

  const todayIso = toLocalDateStr();
  const todayDisabled = isDateDisabled(todayIso);
  const gridCells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const weekdays = zh ? WEEKDAYS_ZH : WEEKDAYS_EN;

  const variantClasses =
    variant === "inline"
      ? "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-mono font-semibold transition-colors"
      : variant === "compact"
        ? "w-full flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[14px] transition-colors"
        : "w-full flex items-center justify-between gap-2.5 rounded-xl border px-4 py-3 text-[14px] transition-colors";

  const stateClasses = disabled
    ? "bg-zinc-100/80 border-zinc-200/80 text-zinc-400 cursor-not-allowed"
    : open
      ? "bg-white border-zinc-400 text-zinc-950 ring-4 ring-zinc-900/[0.06] cursor-pointer"
      : `bg-white border-zinc-200/90 hover:border-zinc-300 hover:bg-zinc-50/40 text-zinc-900 cursor-pointer ${
          variant === "inline" ? "" : "shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
        }`;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open && !disabled}
        aria-label={ariaLabel}
        title={title}
        onClick={handleToggle}
        className={`${variantClasses} ${stateClasses}`}
      >
        {parsedValue ? (
          variant === "inline" ? (
            <span className="tabular-nums">{value}</span>
          ) : (
            <span className="font-medium tabular-nums tracking-tight">
              {parsedValue.yyyy}
              <span className="text-zinc-300 mx-1">/</span>
              {parsedValue.mm}
              <span className="text-zinc-300 mx-1">/</span>
              {parsedValue.dd}
            </span>
          )
        ) : (
          <span className="text-zinc-400 font-normal truncate">
            {placeholder ?? (zh ? "選擇日期" : "Select date")}
          </span>
        )}
        <Calendar
          size={variant === "inline" ? 11 : 15}
          className={`shrink-0 transition-colors ${
            disabled ? "text-zinc-300" : open ? "text-zinc-900" : "text-zinc-400"
          }`}
        />
      </button>

      {open &&
        !disabled &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-modal="false"
            aria-label={ariaLabel || (zh ? "選擇日期" : "Choose date")}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: POPOVER_WIDTH,
            }}
            className="z-[70] w-[292px] mentorion-popover-enter rounded-2xl border border-zinc-200/80 bg-white/98 backdrop-blur-sm p-3.5 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.16),0_4px_12px_-4px_rgba(15,23,42,0.06)] select-none"
          >
            {/* Header */}
            <div className="flex items-center justify-between mb-2.5">
              <button
                type="button"
                onClick={() => setViewMode((m) => (m === "days" ? "months" : "days"))}
                className="font-display text-[14px] font-semibold tracking-tight text-zinc-950 hover:bg-zinc-100 px-2 py-1 -ml-1 rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>
                  {viewMode === "days"
                    ? zh
                      ? `${viewYear} 年 ${viewMonth + 1} 月`
                      : `${MONTHS_EN[viewMonth]} ${viewYear}`
                    : zh
                      ? `${viewYear} 年`
                      : `${viewYear}`}
                </span>
                <ChevronDown
                  size={13}
                  className={`text-zinc-500 transition-transform duration-150 ${
                    viewMode === "months" ? "rotate-180 text-zinc-900" : ""
                  }`}
                />
              </button>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={
                    viewMode === "days"
                      ? zh
                        ? "上個月"
                        : "Previous month"
                      : zh
                        ? "上一年"
                        : "Previous year"
                  }
                  onClick={() => handleStep(-1)}
                  className="w-7 h-7 rounded-lg text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  aria-label={
                    viewMode === "days"
                      ? zh
                        ? "下個月"
                        : "Next month"
                      : zh
                        ? "下一年"
                        : "Next year"
                  }
                  onClick={() => handleStep(1)}
                  className="w-7 h-7 rounded-lg text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>

            {viewMode === "days" ? (
              <>
                {/* Weekday headers */}
                <div className="grid grid-cols-7 mb-1 pb-1.5 border-b border-zinc-100">
                  {weekdays.map((dayLabel, idx) => (
                    <div
                      key={dayLabel}
                      className={`text-[11px] font-semibold text-center ${
                        idx === 0 || idx === 6 ? "text-zinc-600" : "text-zinc-400"
                      }`}
                    >
                      {dayLabel}
                    </div>
                  ))}
                </div>

                {/* Fixed 42-cell calendar grid */}
                <div className="grid grid-cols-7 gap-0.5" role="grid">
                  {gridCells.map((cell) => {
                    const cellDisabled = isDateDisabled(cell.iso);
                    const isSelected = cell.iso === value;
                    const isToday = cell.iso === todayIso;

                    let cellClasses =
                      "h-8 w-full rounded-xl text-[12.5px] tabular-nums flex items-center justify-center relative transition-colors duration-150 ";

                    if (cellDisabled) {
                      cellClasses += "text-zinc-200 cursor-not-allowed";
                    } else if (isSelected) {
                      cellClasses += "bg-zinc-900 text-white font-semibold cursor-pointer";
                    } else if (isToday) {
                      cellClasses +=
                        "bg-zinc-100 text-zinc-900 font-semibold hover:bg-zinc-200/80 cursor-pointer";
                    } else if (cell.inCurrentMonth) {
                      cellClasses +=
                        "text-zinc-800 hover:bg-zinc-100 hover:text-zinc-950 font-medium cursor-pointer";
                    } else {
                      cellClasses +=
                        "text-zinc-300 hover:bg-zinc-50 hover:text-zinc-600 cursor-pointer";
                    }

                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={cellDisabled}
                        aria-selected={isSelected || undefined}
                        aria-label={cell.iso}
                        onClick={() => handleSelectDate(cell.iso)}
                        className={cellClasses}
                      >
                        <span>{cell.day}</span>
                        {isToday && !isSelected && (
                          <span className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-zinc-950" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="grid grid-cols-3 gap-1.5 py-2">
                {Array.from({ length: 12 }, (_, idx) => {
                  const isCurrentViewMonth = idx === viewMonth;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setViewMonth(idx);
                        setViewMode("days");
                      }}
                      className={`py-2.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                        isCurrentViewMonth
                          ? "bg-zinc-950 text-white"
                          : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950"
                      }`}
                    >
                      {zh ? `${idx + 1}月` : MONTHS_SHORT_EN[idx]}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Footer */}
            <div className="mt-2.5 pt-2.5 border-t border-zinc-100 flex items-center justify-between">
              <button
                type="button"
                disabled={todayDisabled}
                onClick={() => handleSelectDate(todayIso)}
                className="px-2.5 py-1 rounded-lg text-[12px] font-medium text-zinc-700 hover:text-zinc-950 hover:bg-zinc-100 disabled:text-zinc-300 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {zh ? "今天" : "Today"}
              </button>
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                {value || "—"}
              </span>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
