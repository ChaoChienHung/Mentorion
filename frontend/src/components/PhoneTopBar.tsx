import type { ReactNode } from "react";
import { ArrowLeft, Ellipsis, X } from "lucide-react";
import type { MentorionLang } from "../i18n";

/** One line that stays at the top of a phone page: back, what this is, and "⋯" for the rest. */
export function PhoneTopBar({
  onBack,
  onMore,
  lang,
  children,
  below,
  action,
  close = false,
  className = "",
}: {
  onBack: () => void;
  onMore?: () => void;
  lang: MentorionLang;
  children?: ReactNode;
  below?: ReactNode;
  /** One more button, left of "⋯". */
  action?: ReactNode;
  /** X instead of the arrow: leaves for good rather than one step back. */
  close?: boolean;
  className?: string;
}) {
  const zh = lang === "zh-Hant";
  return (
    <div className={`sticky top-0 z-20 border-b border-zinc-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-md ${className}`}>
      <div className="flex h-13 items-center gap-1 px-1.5">
        <button type="button" onClick={onBack} aria-label={close ? (zh ? "關閉" : "Close") : zh ? "返回" : "Back"} className="shrink-0 p-3 text-zinc-700">
          {close ? <X size={20} /> : <ArrowLeft size={19} />}
        </button>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2">{children}</div>
        {action}
        {onMore ? (
          <button type="button" onClick={onMore} aria-label={zh ? "更多" : "More"} className="shrink-0 p-3 text-zinc-700">
            <Ellipsis size={19} />
          </button>
        ) : (
          <span className="w-11 shrink-0" />
        )}
      </div>
      {below}
    </div>
  );
}
