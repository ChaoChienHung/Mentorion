export const WORKSPACE_SCROLL_CONTAINER_ID = "app-workspace-scroll";

/**
 * Synchronously resets both desktop (inner workspace container) and mobile
 * (window) scroll positions, bypassing `html { scroll-behavior: smooth }` so
 * collapsing-height view transitions never animate or stall mid-page.
 */
export function resetWorkspaceScroll(): void {
  const container = document.getElementById(WORKSPACE_SCROLL_CONTAINER_ID);
  if (container) {
    container.scrollTop = 0;
    container.scrollLeft = 0;
  }
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}
