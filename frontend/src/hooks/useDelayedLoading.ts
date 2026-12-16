import { useEffect, useState } from "react";

export function useDelayedLoading(loading: boolean, delayMs = 150): boolean {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setElapsed(true), delayMs);
    return () => {
      window.clearTimeout(timer);
      setElapsed(false);
    };
  }, [loading, delayMs]);

  return loading && elapsed;
}
