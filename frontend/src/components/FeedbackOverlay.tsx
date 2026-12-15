import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Check, X } from "lucide-react";
import {
  ToastContext,
  type ToastMessage,
  type ToastTone,
} from "../context/toastContext";

export type { ToastMessage, ToastTone };

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ToastBanner({
  toast,
  visible = true,
  onDismiss,
}: {
  toast: ToastMessage | null;
  visible?: boolean;
  onDismiss: () => void;
}) {
  if (!toast || typeof document === "undefined") return null;

  const isError = toast.tone === "error";

  return createPortal(
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-hidden={!visible}
      className={`fixed left-1/2 bottom-[max(1.5rem,env(safe-area-inset-bottom))] -translate-x-1/2 z-[90] w-max max-w-[min(440px,calc(100vw-24px))] transition-all duration-200 ease-out motion-reduce:transition-none ${
        visible
          ? "opacity-100 translate-y-0 pointer-events-auto"
          : "opacity-0 translate-y-2.5 pointer-events-none"
      }`}
    >
      <div className="flex items-center gap-2.5 rounded-2xl bg-zinc-950/92 text-white border border-white/12 backdrop-blur-md shadow-[0_18px_44px_-8px_rgba(0,0,0,0.34)] px-3.5 py-2.5 text-xs sm:text-[13px] leading-snug">
        <span
          className={`w-6 h-6 rounded-full shrink-0 inline-flex items-center justify-center border ${
            isError
              ? "bg-rose-400/15 border-rose-400/30 text-rose-300"
              : "bg-emerald-400/15 border-emerald-400/30 text-emerald-300"
          }`}
        >
          {isError ? (
            <AlertCircle size={13} strokeWidth={2.2} />
          ) : (
            <Check size={13} strokeWidth={2.5} />
          )}
        </span>
        <span className="min-w-0 flex-1 font-medium text-zinc-100 break-words">
          {toast.text}
        </span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="shrink-0 p-1 -mr-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X size={13} />
        </button>
      </div>
    </div>,
    document.body,
  );
}

const TOAST_EXIT_MS = 220;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimerRef = useRef<number | null>(null);
  const clearTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const dismissToast = useCallback(() => {
    clearTimers();
    setVisible(false);
    clearTimerRef.current = window.setTimeout(() => {
      setToast(null);
      clearTimerRef.current = null;
    }, TOAST_EXIT_MS);
  }, [clearTimers]);

  const showToast = useCallback(
    (text: string, tone: ToastTone = "default", durationMs?: number) => {
      clearTimers();
      const duration =
        durationMs ?? (tone === "error" ? 3800 : text.length > 35 ? 3200 : 2600);
      setToast({ id: Date.now(), text, tone });
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        setVisible(true);
      });
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = null;
        setVisible(false);
        clearTimerRef.current = window.setTimeout(() => {
          setToast(null);
          clearTimerRef.current = null;
        }, TOAST_EXIT_MS);
      }, duration);
    },
    [clearTimers],
  );

  useEffect(() => clearTimers, [clearTimers]);

  const value = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastBanner toast={toast} visible={visible} onDismiss={dismissToast} />
    </ToastContext.Provider>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={() => {
        if (!busy) onCancel();
      }}
      className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-zinc-200 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <h4
            id="confirm-dialog-title"
            className="text-base font-bold font-display text-zinc-950"
          >
            {title}
          </h4>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close"
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-900 disabled:opacity-50 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <p className="text-xs text-zinc-600 leading-relaxed whitespace-pre-line">
          {message}
        </p>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            data-destructive={destructive ? "true" : "false"}
            className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
