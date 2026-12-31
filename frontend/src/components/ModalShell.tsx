import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBackLayer } from "../hooks/useBackLayer";

export type ModalTier = "base" | "nested" | "confirm";

export interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  tier?: ModalTier;
  dismissDisabled?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  scrollBackdrop?: boolean;
  /** With `scrollBackdrop`: no space around the child, so it can cover the window. */
  fullBleed?: boolean;
  ariaLabelledBy?: string;
  backdropClassName?: string;
  /** The phone's Back button; `onClose` when left out. */
  onBack?: () => void;
}

const TIER_Z_CLASS: Record<ModalTier, string> = {
  base: "z-[60]",
  nested: "z-[65]",
  confirm: "z-[70]",
};

export function ModalShell({
  open,
  onClose,
  children,
  tier = "base",
  dismissDisabled = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  scrollBackdrop = false,
  fullBleed = false,
  ariaLabelledBy,
  backdropClassName,
  onBack = onClose,
}: ModalShellProps) {
  useBackLayer(open, () => {
    if (!dismissDisabled) onBack();
  });
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !dismissDisabled) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, closeOnEscape, dismissDisabled, onClose]);

  if (!open) return null;

  const zCls = TIER_Z_CLASS[tier];
  const handleBackdropMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && closeOnBackdrop && !dismissDisabled) {
      onClose();
    }
  };

  const content = scrollBackdrop ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      onMouseDown={handleBackdropMouseDown}
      className={
        backdropClassName ??
        `fixed inset-0 ${zCls} overflow-y-auto bg-zinc-950/45 backdrop-blur-xs`
      }
    >
      <div
        onMouseDown={handleBackdropMouseDown}
        className={`min-h-full flex items-start justify-center ${fullBleed ? "" : "p-4 md:p-8"}`}
      >
        {children}
      </div>
    </div>
  ) : (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      onMouseDown={handleBackdropMouseDown}
      className={
        backdropClassName ??
        `fixed inset-0 ${zCls} flex items-center justify-center bg-zinc-950/45 backdrop-blur-[2px] p-4`
      }
    >
      {children}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
