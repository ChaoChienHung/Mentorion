import { createContext, useContext } from "react";

export type ToastTone = "default" | "success" | "error";

export type ToastMessage = {
  id: number;
  text: string;
  tone?: ToastTone;
};

export type ToastContextValue = {
  showToast: (text: string, tone?: ToastTone, durationMs?: number) => void;
  dismissToast: () => void;
};

export const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
  dismissToast: () => {},
});

export const useToast = () => useContext(ToastContext);
