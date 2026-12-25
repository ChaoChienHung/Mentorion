import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Check, X } from "lucide-react";
import {
  ToastContext,
  type ToastMessage,
  type ToastTone,
} from "../context/toastContext";
import { ModalShell } from "./ModalShell";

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
      className={`fixed left-1/2 bottom-[calc(var(--mobile-nav-h)+1.25rem)] md:bottom-7 -translate-x-1/2 z-[90] w-max max-w-[min(480px,calc(100vw-32px))] transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        visible
          ? "opacity-100 translate-y-0 scale-100 pointer-events-auto"
          : "opacity-0 translate-y-3 scale-[0.97] pointer-events-none"
      }`}
    >
      <div className="flex items-center gap-3 rounded-[1.75rem] bg-zinc-900/88 text-white ring-1 ring-white/10 backdrop-blur-xl shadow-[0_12px_40px_-12px_rgba(0,0,0,0.35),0_4px_14px_-6px_rgba(0,0,0,0.18)] pl-3 pr-2 py-2.5 text-sm sm:text-[15px] leading-snug">
        <span
          className={`w-8 h-8 rounded-full shrink-0 inline-flex items-center justify-center ${
            isError ? "bg-rose-400/18 text-rose-300" : "bg-emerald-400/18 text-emerald-300"
          }`}
        >
          {isError ? (
            <AlertCircle size={16} strokeWidth={2.2} />
          ) : (
            <Check size={16} strokeWidth={2.6} />
          )}
        </span>
        <span className="min-w-0 flex-1 font-medium text-zinc-50 break-words pr-1">
          {toast.text}
        </span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full text-zinc-500 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>
    </div>,
    document.body,
  );
}

const TOAST_EXIT_MS = 300;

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
  return (
    <ModalShell
      open={open}
      tier="confirm"
      ariaLabelledBy="confirm-dialog-title"
      dismissDisabled={busy}
      onClose={onCancel}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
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
    </ModalShell>
  );
}
