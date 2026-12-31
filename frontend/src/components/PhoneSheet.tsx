import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useBackLayer } from "../hooks/useBackLayer";
import type { MentorionLang } from "../i18n";

interface PhoneSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  lang: MentorionLang;
  children: ReactNode;
  /** Stays in view under the scrolling part. */
  footer?: ReactNode;
}

/** Slides up from the bottom of a phone screen: everything a page keeps out of sight until asked for. */
export function PhoneSheet({ open, onClose, title, lang, children, footer }: PhoneSheetProps) {
  useBackLayer(open, onClose);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="phone-sheet fixed inset-0 z-[64] flex items-end bg-zinc-950/40"
    >
      <div className="flex max-h-[85dvh] w-full flex-col rounded-t-2xl bg-white text-left text-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 py-1.5 pl-5 pr-2">
          <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={lang === "zh-Hant" ? "關閉" : "Close"} className="p-3 text-zinc-500">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-3">{children}</div>
        {footer && <div className="border-t border-zinc-200 px-5 pt-3">{footer}</div>}
        <div className="h-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0" />
      </div>
    </div>,
    document.body,
  );
}

export function SheetAction({
  icon,
  label,
  detail,
  onClick,
  disabled,
  danger,
}: {
  icon: ReactNode;
  label: string;
  detail?: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-12 w-full items-center gap-3 text-left text-sm font-medium disabled:opacity-35 ${danger ? "text-rose-700" : "text-zinc-900"}`}
    >
      <span className="shrink-0 text-zinc-500">{icon}</span>
      <span className="min-w-0 flex-1">{label}</span>
      {detail && <span className="shrink-0 text-xs text-zinc-500">{detail}</span>}
    </button>
  );
}
