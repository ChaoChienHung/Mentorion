import { useCallback, useMemo } from "react";
import { useToast } from "../context/toastContext";

export interface RunWithToastOptions<T> {
  success?: string | ((result: T) => string | null | undefined);
  error?: string | ((err: unknown) => string);
}

export function useActionNotify() {
  const { showToast, dismissToast } = useToast();

  const notifySuccess = useCallback(
    (text: string, durationMs?: number) => {
      showToast(text, "success", durationMs);
    },
    [showToast],
  );

  const notifyError = useCallback(
    (text: string, durationMs?: number) => {
      showToast(text, "error", durationMs);
    },
    [showToast],
  );

  const notifyInfo = useCallback(
    (text: string, durationMs?: number) => {
      showToast(text, "default", durationMs);
    },
    [showToast],
  );

  const runWithToast = useCallback(
    async <T,>(
      action: () => Promise<T>,
      options?: RunWithToastOptions<T>,
    ): Promise<T> => {
      try {
        const result = await action();
        const successMsg =
          typeof options?.success === "function"
            ? options.success(result)
            : options?.success;
        if (successMsg) {
          showToast(successMsg, "success");
        }
        return result;
      } catch (err) {
        const errorMsg =
          typeof options?.error === "function"
            ? options.error(err)
            : options?.error || (err instanceof Error ? err.message : String(err));
        if (errorMsg) {
          showToast(errorMsg, "error");
        }
        throw err;
      }
    },
    [showToast],
  );

  return useMemo(
    () => ({
      notifySuccess,
      notifyError,
      notifyInfo,
      runWithToast,
      dismissToast,
    }),
    [notifySuccess, notifyError, notifyInfo, runWithToast, dismissToast],
  );
}
