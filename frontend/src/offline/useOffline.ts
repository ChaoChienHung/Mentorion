import { useSyncExternalStore } from "react";
import { offline } from "./mentorion";

/** This device's offline state; re-renders when it changes. */
export const useOffline = () => useSyncExternalStore(offline.subscribe, offline.getStatus);
