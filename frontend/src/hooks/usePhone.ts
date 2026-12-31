import { useSyncExternalStore } from "react";

/** Same breakpoint as Tailwind's `md`. For phone screens whose order or folding CSS alone cannot give. */
const query = window.matchMedia("(max-width: 767px)");

function subscribe(notify: () => void) {
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export const usePhone = () => useSyncExternalStore(subscribe, () => query.matches);
