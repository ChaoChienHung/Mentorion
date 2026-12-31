import { useEffect, useState } from "react";

/** How much of the bottom of the window the on-screen keyboard covers; `position: fixed` does not know. */
export function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)));
    update();
    view.addEventListener("resize", update);
    view.addEventListener("scroll", update);
    return () => {
      view.removeEventListener("resize", update);
      view.removeEventListener("scroll", update);
      setInset(0);
    };
  }, [active]);
  return inset;
}
