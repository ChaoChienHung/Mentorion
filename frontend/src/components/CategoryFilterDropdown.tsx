import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import type { MentorionLang } from "../i18n";
import {
  type CategoryFilterOption,
  getCategoryDisplayLabel,
  getCategorySuffix,
  UNCATEGORIZED_CATEGORY_KEY,
} from "../utils/category";

export interface CategoryFilterDropdownProps {
  options: CategoryFilterOption[];
  selectedKeys: string[] | null;
  onChange: (nextKeys: string[] | null) => void;
  lang: MentorionLang;
  size?: "sm" | "default";
  variant?: "light" | "on-dark";
  allLabel?: string;
  className?: string;
  ariaLabel?: string;
}

function splitHierarchy(label: string): { parent: string | null; leaf: string } {
  const parts = label
    .split(/[\\/]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return { parent: null, leaf: parts[0] || label };
  }
  return {
    parent: parts.slice(0, -1).join(" / "),
    leaf: parts[parts.length - 1],
  };
}

export function CategoryFilterDropdown({
  options,
  selectedKeys,
  onChange,
  lang,
  size = "default",
  variant = "light",
  allLabel,
  className = "",
  ariaLabel,
}: CategoryFilterDropdownProps) {
  const zh = lang === "zh-Hant";
  const resolvedAllLabel = allLabel ?? (zh ? "全部分類" : "All Categories");

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({
    top: 0,
    left: 0,
    width: 280,
    maxHeight: 340,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const disabled = options.length === 0;

  const effectiveSelected = useMemo(() => {
    const allKeys = options.map((o) => o.key);
    if (selectedKeys === null) return allKeys;
    const valid = new Set(allKeys);
    return selectedKeys.filter((k) => valid.has(k));
  }, [options, selectedKeys]);

  const allSelected =
    options.length > 0 &&
    (selectedKeys === null || effectiveSelected.length === options.length);
  const isFiltered = !disabled && !allSelected;

  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const gap = 6;
    const menuWidth = Math.min(Math.max(rect.width, 280), window.innerWidth - margin * 2);

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const availableSpace = Math.max(spaceBelow, spaceAbove, 200);
    const maxMenuHeight = Math.min(340, availableSpace);
    const menuHeight = Math.min(menuRef.current?.offsetHeight || maxMenuHeight, maxMenuHeight);

    let top = rect.bottom + gap;
    if (rect.bottom + gap + menuHeight > window.innerHeight - margin && spaceAbove > spaceBelow) {
      top = rect.top - menuHeight - gap;
    }
    const maxTop = Math.max(margin, window.innerHeight - menuHeight - margin);
    top = Math.min(Math.max(margin, top), maxTop);

    const maxLeft = Math.max(margin, window.innerWidth - menuWidth - margin);
    const left = Math.max(margin, Math.min(rect.left, maxLeft));

    setCoords({ top, left, width: menuWidth, maxHeight: maxMenuHeight });
  }, []);

  useLayoutEffect(() => {
    if (!open || disabled) return;
    updatePosition();
    const handleResize = () => updatePosition();
    const handleScroll = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      updatePosition();
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, disabled, updatePosition]);

  useEffect(() => {
    if (!open || disabled) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeMenu();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [open, disabled, closeMenu]);

  useEffect(() => {
    if (open && !disabled) {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [open, disabled]);

  const visibleOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const label = opt.label.toLowerCase();
      const suffix = opt.isUncategorized ? label : getCategorySuffix(opt.label).toLowerCase();
      return label.includes(q) || suffix.includes(q);
    });
  }, [options, query]);

  const toggleOption = (key: string) => {
    const currentSet = new Set(effectiveSelected);
    if (currentSet.has(key)) {
      currentSet.delete(key);
    } else {
      currentSet.add(key);
    }
    if (currentSet.size >= options.length) {
      onChange(null);
    } else {
      onChange(Array.from(currentSet));
    }
  };

  let triggerLabel: string;
  if (disabled) {
    triggerLabel = zh ? "尚無分類" : "No categories";
  } else if (allSelected) {
    triggerLabel = `${resolvedAllLabel} (${options.length})`;
  } else if (effectiveSelected.length === 0) {
    triggerLabel = zh ? "未選擇 (0)" : "None (0)";
  } else if (effectiveSelected.length === 1) {
    const onlyKey = effectiveSelected[0];
    const shortName =
      onlyKey === UNCATEGORIZED_CATEGORY_KEY
        ? getCategoryDisplayLabel(onlyKey, lang)
        : getCategorySuffix(onlyKey);
    triggerLabel = `${shortName} (1/${options.length})`;
  } else {
    triggerLabel = zh
      ? `已選 ${effectiveSelected.length}/${options.length}`
      : `Selected ${effectiveSelected.length}/${options.length}`;
  }

  const sizeCls =
    size === "sm"
      ? "h-[34px] px-3 text-xs rounded-xl"
      : "h-[38px] px-3.5 text-xs rounded-xl";

  let triggerToneCls: string;
  if (disabled) {
    triggerToneCls =
      variant === "on-dark"
        ? "bg-white/10 border-white/15 text-white/40 cursor-not-allowed"
        : "bg-zinc-100/80 border-zinc-200/80 text-zinc-400 cursor-not-allowed";
  } else if (variant === "on-dark") {
    triggerToneCls = isFiltered
      ? "bg-white border-white text-zinc-950 font-semibold hover:bg-zinc-100 cursor-pointer"
      : "bg-white/12 border-white/25 hover:bg-white/20 text-white font-medium cursor-pointer";
  } else {
    triggerToneCls = isFiltered
      ? "bg-zinc-950 border-zinc-950 text-white font-medium hover:bg-zinc-800 cursor-pointer"
      : "bg-white border-zinc-200/90 hover:border-zinc-300 hover:bg-zinc-50/70 text-zinc-800 font-medium shadow-[0_1px_2px_rgba(15,23,42,0.03)] cursor-pointer";
  }

  return (
    <div className={`relative inline-flex ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open && !disabled}
        aria-label={ariaLabel || `${resolvedAllLabel}: ${triggerLabel}`}
        onClick={() => {
          if (disabled) return;
          if (open) closeMenu();
          else setOpen(true);
        }}
        className={`w-full inline-flex items-center justify-between gap-2 border transition-all duration-150 ${sizeCls} ${triggerToneCls}`}
      >
        <span className="truncate">{triggerLabel}</span>
        <ChevronDown
          size={13}
          className={`shrink-0 transition-transform duration-150 ${
            open && !disabled ? "rotate-180" : ""
          } ${
            variant === "on-dark"
              ? isFiltered
                ? "text-zinc-700"
                : "text-white/75"
              : isFiltered
                ? "text-zinc-300"
                : "text-zinc-400"
          }`}
        />
      </button>

      {open &&
        !disabled &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label={resolvedAllLabel}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
            }}
            className="z-[75] flex flex-col mentorion-popover-enter rounded-2xl border border-zinc-200/90 bg-white/98 backdrop-blur-sm p-2.5 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.18),0_4px_12px_-4px_rgba(15,23,42,0.06)] space-y-2 text-left"
          >
            {/* Select all / Clear all action bar (PiggyNest FilterPicker style) */}
            <div className="grid grid-cols-2 gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onChange(null)}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  allSelected
                    ? "bg-zinc-950 border-zinc-950 text-white"
                    : "bg-zinc-50 border-zinc-200 text-zinc-700 hover:border-zinc-900 hover:bg-white"
                }`}
              >
                {zh ? "全選" : "Select all"}
              </button>
              <button
                type="button"
                onClick={() => onChange([])}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  effectiveSelected.length === 0
                    ? "bg-zinc-950 border-zinc-950 text-white"
                    : "bg-zinc-50 border-zinc-200 text-zinc-700 hover:border-zinc-900 hover:bg-white"
                }`}
              >
                {zh ? "全部清除" : "Clear all"}
              </button>
            </div>

            {/* Category search */}
            <div className="relative shrink-0">
              <Search
                size={13}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={zh ? "搜尋分類..." : "Search categories..."}
                aria-label={zh ? "搜尋分類" : "Search categories"}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs text-zinc-900"
              />
            </div>

            {/* Scrollable checkbox list */}
            <div className="flex-1 min-h-0 max-h-[216px] overflow-y-auto overscroll-contain mentorion-scroll-list space-y-0.5 pr-1">
              {visibleOptions.length === 0 ? (
                <p className="py-4 text-center text-xs text-zinc-400">
                  {zh ? "沒有符合的分類" : "No matching categories."}
                </p>
              ) : (
                visibleOptions.map((opt) => {
                  const checked = effectiveSelected.includes(opt.key);
                  const { parent, leaf } = opt.isUncategorized
                    ? { parent: null, leaf: opt.label }
                    : splitHierarchy(opt.label);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => toggleOption(opt.key)}
                      className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                        checked ? "bg-zinc-50 hover:bg-zinc-100" : "hover:bg-zinc-50"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                            checked
                              ? "bg-zinc-950 border-zinc-950 text-white"
                              : "bg-white border-zinc-300"
                          }`}
                        >
                          {checked && <Check size={11} strokeWidth={2.5} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          {parent && (
                            <div className="text-[10px] text-zinc-400 truncate leading-tight">
                              {parent}
                            </div>
                          )}
                          <div
                            className={`text-xs truncate ${
                              opt.isUncategorized
                                ? "italic text-zinc-500 font-medium"
                                : "text-zinc-800 font-medium"
                            }`}
                            title={opt.label}
                          >
                            {leaf}
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-400 shrink-0 tabular-nums">
                        {opt.count}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
