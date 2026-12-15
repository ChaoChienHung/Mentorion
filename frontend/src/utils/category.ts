/**
 * Extract the leaf/suffix segment of a hierarchical category path (e.g.
 * "Artificial Intelligence / Reinforcement Learning" -> "Reinforcement Learning").
 */
export function getCategorySuffix(
  category?: string | null,
  fallback = "General",
): string {
  if (!category) return fallback;
  const parts = category
    .split(/[\\/]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : fallback;
}
