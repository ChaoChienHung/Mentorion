import { useEffect } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";

export type ToastMessage = {
  id: number;
  text: string;
  tone?: "default" | "error";
};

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
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const isError = toast.tone === "error";

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className="fixed bottom-5 right-5 z-[60] max-w-sm bg-zinc-950 text-white border border-zinc-800 rounded-xl shadow-2xl px-4 py-3 flex items-start gap-2.5 text-xs leading-relaxed"
    >
      {isError ? (
        <AlertCircle size={16} className="shrink-0 mt-0.5 text-zinc-300" />
      ) : (
        <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-zinc-300" />
      )}
      <span className="flex-1 text-zinc-100">{toast.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Close"
        className="shrink-0 p-0.5 rounded-md text-zinc-400 hover:text-white transition-colors cursor-pointer"
      >
        <X size={14} />
      </button>
    </div>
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
