import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
}

interface CustomSelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
  size?: "default" | "compact" | "sm";
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
}

export function CustomSelect({
  value,
  options,
  onChange,
  disabled = false,
  compact = false,
  size,
  className = "",
  ariaLabel,
  placeholder,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 160,
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const resolvedSize = size ?? (compact ? "compact" : "default");

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const gap = 6;
    const menuWidth = Math.min(Math.max(rect.width, 152), window.innerWidth - margin * 2);
    const menuHeight = menuRef.current?.offsetHeight || Math.min(options.length * 36 + 14, 260);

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
  }, [options.length]);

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
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, disabled]);

  const selected = options.find((o) => o.value === value) ?? (placeholder ? undefined : options[0]);
  const displayText = selected?.label ?? (value && options.some((o) => o.value === value) ? value : placeholder || options[0]?.label || "");

  const sizeCls =
    resolvedSize === "sm"
      ? "h-[34px] px-3 text-xs"
      : resolvedSize === "compact"
        ? "px-3 py-2 text-[13px]"
        : "px-4 py-3 text-[14px]";

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open && !disabled}
        aria-label={ariaLabel}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 rounded-xl border text-left transition-all duration-150 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${sizeCls} ${
          disabled
            ? "bg-zinc-100/80 border-zinc-200/80 text-zinc-400 cursor-not-allowed shadow-none"
            : open
              ? "bg-white border-zinc-400 ring-4 ring-zinc-900/[0.06] text-zinc-950 cursor-pointer"
              : "bg-white border-zinc-200/90 hover:border-zinc-300 hover:bg-zinc-50/40 text-zinc-900 cursor-pointer"
        }`}
      >
        <span className={`truncate font-medium ${!selected && placeholder ? "text-zinc-400 font-normal" : ""}`}>
          {displayText}
        </span>
        <ChevronDown
          size={resolvedSize === "sm" ? 14 : 15}
          className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
            open ? "rotate-180 text-zinc-800" : ""
          }`}
        />
      </button>

      {open &&
        !disabled &&
        options.length > 0 &&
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
            className="z-[75] max-h-64 overflow-y-auto overscroll-contain mentorion-scroll-list mentorion-popover-enter rounded-2xl border border-zinc-200/80 bg-white/98 backdrop-blur-sm p-1.5 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.16),0_4px_12px_-4px_rgba(15,23,42,0.06)]"
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-zinc-900 text-white font-medium"
                      : "text-zinc-700 hover:bg-zinc-100/90 hover:text-zinc-950"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check size={14} className="shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
