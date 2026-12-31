import { useEffect, useRef } from "react";
import { usePhone } from "./usePhone";

/**
 * On a phone, the system Back button closes the top layer (sheet, dialog, open note) instead of leaving the app.
 * Each open layer has one history entry; entries are matched to layers once a change settles,
 * so closing a sheet and opening a dialog in the same tap changes nothing.
 */
const layers: { onBack: () => void }[] = [];
let timer = 0;

const depth = () => Number((window.history.state as { layer?: number } | null)?.layer ?? 0);

function settle() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    // Pages set their own scroll position; going back in history must not move them.
    window.history.scrollRestoration = "manual";
    const extra = depth() - layers.length;
    if (extra > 0) window.history.go(-extra);
    for (let layer = depth() + 1; layer <= layers.length; layer++) window.history.pushState({ layer }, "");
  }, 60);
}

window.addEventListener("popstate", () => {
  if (depth() >= layers.length) return;
  layers[layers.length - 1].onBack();
  // A layer that refuses to close gets its entry back.
  settle();
});

// A reload keeps the entries of layers that are no longer open.
if (depth() > 0) settle();

export function useBackLayer(open: boolean, onBack: () => void) {
  const phone = usePhone();
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => {
    if (!phone || !open) return;
    const layer = { onBack: () => latest.current() };
    layers.push(layer);
    settle();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      settle();
    };
  }, [phone, open]);
}
