import { useState } from "react";
import { usePhone } from "./usePhone";

const STORAGE_KEY = "mentorion-quiz-fullscreen";

function savedFullscreen(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Fullscreen (remembered) and the note beside the questions, which needs the full width. */
export function useQuizLayout() {
  const phone = usePhone();
  const [saved, setFullscreenState] = useState(savedFullscreen);
  // A phone has no room for a window inside the page.
  const fullscreen = phone || saved;
  const [split, setSplitState] = useState(false);

  const setFullscreen = (next: boolean) => {
    setFullscreenState(next);
    if (!next) setSplitState(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // The choice then lasts until the page reloads.
    }
  };
  const setSplit = (next: boolean) => {
    setSplitState(next);
    if (next) setFullscreen(true);
  };
  return { phone, fullscreen, split, setFullscreen, setSplit };
}
