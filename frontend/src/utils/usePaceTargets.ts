import { useEffect, useState } from "react";
import type { QuizQuestion } from "../types";
import { loadPaceTargets, PACE_TARGETS_CHANGED_EVENT } from "./quizSelection";

/**
 * Subscribe to user-configured per-question-type pace targets so edits made
 * in Settings take effect immediately across open QuizSetupPanel & QuizPanel views.
 */
export function usePaceTargets(): Record<QuizQuestion["type"], number> {
  const [targets, setTargets] = useState<Record<QuizQuestion["type"], number>>(() =>
    loadPaceTargets(),
  );

  useEffect(() => {
    const sync = () => setTargets(loadPaceTargets());
    window.addEventListener(PACE_TARGETS_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PACE_TARGETS_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return targets;
}
