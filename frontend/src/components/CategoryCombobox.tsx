import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Plus, X } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { getCategorySuffix } from "../utils/category";

export interface CategoryOption {
  name: string;
  count: number;
}

interface CategoryComboboxProps {
  value: string;
  onChange: (value: string) => void;
  categories: CategoryOption[];
  lang: MentorionLang;
  placeholder?: string;
  allowEmpty?: boolean;
  inputClassName?: string;
  ariaLabel?: string;
}

const DEFAULT_INPUT_CLASS =
  "w-full px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 focus:bg-white focus:border-zinc-400 focus:outline-none text-sm leading-relaxed";

export function CategoryCombobox({
  value,
  onChange,
  categories,
  lang,
  placeholder,
  allowEmpty = false,
  inputClassName = DEFAULT_INPUT_CLASS,
  ariaLabel,
}: CategoryComboboxProps) {
  const zh = lang === "zh-Hant";
  const [open, setOpen] = useState(false);
  const [queryActive, setQueryActive] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 240,
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const trimmedValue = value.trim();

  const filteredCategories = useMemo(() => {
    const q = queryActive ? trimmedValue.toLowerCase() : "";
    if (!q) return categories;

    const scored: { opt: CategoryOption; rank: number }[] = [];
    for (const opt of categories) {
      const fullLower = opt.name.toLowerCase();
      const suffixLower = getCategorySuffix(opt.name, "").toLowerCase();
      if (fullLower === q || suffixLower === q) {
        scored.push({ opt, rank: 0 });
      } else if (fullLower.startsWith(q) || suffixLower.startsWith(q)) {
        scored.push({ opt, rank: 1 });
      } else if (fullLower.includes(q)) {
        scored.push({ opt, rank: 2 });
      }
    }
    scored.sort(
      (a, b) =>
        a.rank - b.rank || b.opt.count - a.opt.count || a.opt.name.localeCompare(b.opt.name),
    );
    return scored.map((s) => s.opt);
  }, [categories, queryActive, trimmedValue]);

  const hasExactMatch = useMemo(() => {
    if (!trimmedValue) return true;
    const lower = trimmedValue.toLowerCase();
    return categories.some((c) => c.name.toLowerCase() === lower);
  }, [categories, trimmedValue]);

  const showNewRow = trimmedValue.length > 0 && !hasExactMatch;

  const updatePosition = useCallback(() => {
    const wrapper = containerRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const margin = 12;
    const gap = 6;
    const menuWidth = Math.min(Math.max(rect.width, 220), window.innerWidth - margin * 2);
    const estimatedRows = filteredCategories.length + (showNewRow ? 1 : 0);
    const menuHeight = menuRef.current?.offsetHeight || Math.min(Math.max(estimatedRows, 1) * 38 + 44, 280);

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;

    let top = rect.bottom + gap;
    if (rect.bottom + gap + menuHeight > window.innerHeight - margin && spaceAbove > spaceBelow) {
      top = rect.top - menuHeight - gap;
    }
    const maxTop = Math.max(margin, window.innerHeight - menuHeight - margin);
    top = Math.min(Math.max(margin, top), maxTop);

    const maxLeft = Math.max(margin, window.innerWidth - menuWidth - margin);
    const left = Math.max(margin, Math.min(rect.left, maxLeft));

    setCoords({ top, left, width: menuWidth });
  }, [filteredCategories.length, showNewRow]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const handleReposition = () => updatePosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
      setQueryActive(false);
      setActiveIdx(-1);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setQueryActive(false);
        setActiveIdx(-1);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selectCategory = (name: string) => {
    onChange(name);
    setOpen(false);
    setQueryActive(false);
    setActiveIdx(-1);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIdx(filteredCategories.length > 0 ? 0 : -1);
        return;
      }
      if (filteredCategories.length > 0) {
        setActiveIdx((prev) => (prev + 1) % filteredCategories.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIdx(filteredCategories.length > 0 ? filteredCategories.length - 1 : -1);
        return;
      }
      if (filteredCategories.length > 0) {
        setActiveIdx((prev) => (prev <= 0 ? filteredCategories.length - 1 : prev - 1));
      }
    } else if (e.key === "Enter" && open) {
      if (activeIdx >= 0 && activeIdx < filteredCategories.length) {
        e.preventDefault();
        selectCategory(filteredCategories[activeIdx].name);
      } else if (showNewRow) {
        e.preventDefault();
        setOpen(false);
        setQueryActive(false);
      }
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
      setQueryActive(false);
      setActiveIdx(-1);
    }
  };

  const showClear = allowEmpty && value.length > 0;
  const hasPopoverContent = filteredCategories.length > 0 || showNewRow;

  return (
    <div ref={containerRef} className="relative">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open && hasPopoverContent}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        onFocus={() => {
          setQueryActive(false);
          setActiveIdx(-1);
          setOpen(true);
        }}
        onClick={() => {
          if (!open) {
            setQueryActive(false);
            setOpen(true);
          }
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setQueryActive(true);
          setActiveIdx(-1);
          setOpen(true);
        }}
        onKeyDown={handleInputKeyDown}
        className={`${inputClassName} ${showClear ? "pr-14" : "pr-9"}`}
      />

      <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
        {showClear && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={zh ? "清除分類" : "Clear category"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange("");
              setQueryActive(false);
              setActiveIdx(-1);
              setOpen(true);
              inputRef.current?.focus();
            }}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 hover:bg-zinc-200/60 transition-colors cursor-pointer"
          >
            <X size={13} />
          </button>
        )}
        <button
          type="button"
          tabIndex={-1}
          aria-label={zh ? "顯示既有分類建議" : "Show existing categories"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) {
              setOpen(false);
              setQueryActive(false);
            } else {
              setQueryActive(false);
              setActiveIdx(-1);
              setOpen(true);
              inputRef.current?.focus();
            }
          }}
          className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 hover:bg-zinc-200/60 transition-colors cursor-pointer"
        >
          <ChevronDown
            size={14}
            className={`transition-transform duration-150 ${open ? "rotate-180 text-zinc-800" : ""}`}
          />
        </button>
      </div>

      {open &&
        hasPopoverContent &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
            }}
            className="z-[75] max-h-64 overflow-y-auto mentorion-popover-enter rounded-2xl border border-zinc-200/80 bg-white/98 backdrop-blur-sm p-1.5 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.16),0_4px_12px_-4px_rgba(15,23,42,0.06)]"
          >
            {filteredCategories.length > 0 && (
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                {zh ? "既有分類推薦（點選沿用）" : "Existing categories (reuse)"}
              </div>
            )}

            {filteredCategories.map((opt, idx) => {
              const isSelected = trimmedValue.toLowerCase() === opt.name.toLowerCase();
              const isHighlighted = idx === activeIdx;
              return (
                <button
                  key={opt.name}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => selectCategory(opt.name)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer text-left ${
                    isSelected
                      ? "bg-zinc-900 text-white font-medium"
                      : isHighlighted
                        ? "bg-zinc-100 text-zinc-950"
                        : "text-zinc-700 hover:bg-zinc-100/90 hover:text-zinc-950"
                  }`}
                >
                  <span className="truncate">{opt.name}</span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                        isSelected ? "bg-white/15 text-zinc-200" : "bg-zinc-100 text-zinc-500"
                      }`}
                    >
                      {zh ? `${opt.count} 篇` : opt.count}
                    </span>
                    {isSelected && <Check size={13} className="shrink-0" />}
                  </span>
                </button>
              );
            })}

            {showNewRow && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectCategory(trimmedValue)}
                className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-[12px] text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 transition-colors cursor-pointer text-left ${
                  filteredCategories.length > 0 ? "mt-1 pt-2 border-t border-zinc-100" : ""
                }`}
              >
                <Plus size={12} className="shrink-0 text-zinc-500" />
                <span className="truncate">
                  {zh ? `使用新分類「${trimmedValue}」` : `Use new category "${trimmedValue}"`}
                </span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
