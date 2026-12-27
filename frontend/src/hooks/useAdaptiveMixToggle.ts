import { useCallback, useEffect, useState } from "react";
import type { QuizMixSettings } from "../utils/adaptiveMix";
import { useActionNotify } from "./useActionNotify";

const CHANGED_EVENT = "mentorion-adaptive-mix-changed";

/**
 * 「適性配題」的勾選狀態。後端記住上次的選擇，出題與抽題介面共用。
 * `enabled` 在讀到之前是 null；`saving` 時先不要出題，避免後端還在用舊的狀態。
 */
export function useAdaptiveMixToggle(active: boolean) {
  const { notifyError } = useActionNotify();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    fetch("/api/quiz/adaptive-mix")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: QuizMixSettings | null) => {
        if (!cancelled && data) setEnabled(data.enabled);
      })
      .catch(() => {});
    const onChanged = (e: Event) => setEnabled((e as CustomEvent<boolean>).detail);
    window.addEventListener(CHANGED_EVENT, onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(CHANGED_EVENT, onChanged);
    };
  }, [active]);

  const toggle = useCallback(async () => {
    if (enabled === null || saving) return;
    const next = !enabled;
    setSaving(true);
    try {
      const res = await fetch("/api/quiz/adaptive-mix", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: next }));
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [enabled, saving, notifyError]);

  return { enabled, saving, toggle };
}
