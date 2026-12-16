import type { MentorionLang } from "../i18n";

export const UNCATEGORIZED_CATEGORY_KEY = "__uncategorized__";

export interface CategoryFilterOption {
  key: string;
  label: string;
  count: number;
  isUncategorized?: boolean;
}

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

export function normalizeCategoryKey(category?: string | null): string {
  const trimmed = (category || "").trim();
  return trimmed ? trimmed : UNCATEGORIZED_CATEGORY_KEY;
}

export function getCategoryDisplayLabel(
  categoryKey: string,
  lang: MentorionLang,
): string {
  if (categoryKey === UNCATEGORIZED_CATEGORY_KEY) {
    return lang === "zh-Hant" ? "未分類" : "Uncategorized";
  }
  return categoryKey;
}

export function buildCategoryFilterOptions<T extends { category?: string | null }>(
  items: ReadonlyArray<T>,
  lang: MentorionLang,
): CategoryFilterOption[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = normalizeCategoryKey(item.category);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const uncategorizedCount = counts.get(UNCATEGORIZED_CATEGORY_KEY) ?? 0;
  counts.delete(UNCATEGORIZED_CATEGORY_KEY);

  const namedOptions: CategoryFilterOption[] = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, count]) => ({
      key,
      label: key,
      count,
    }));

  if (uncategorizedCount > 0) {
    namedOptions.push({
      key: UNCATEGORIZED_CATEGORY_KEY,
      label: getCategoryDisplayLabel(UNCATEGORIZED_CATEGORY_KEY, lang),
      count: uncategorizedCount,
      isUncategorized: true,
    });
  }

  return namedOptions;
}

export function resolveSelectedCategories(
  rawSelected: string[] | null,
  options: ReadonlyArray<CategoryFilterOption>,
): string[] | null {
  if (rawSelected === null) return null;
  if (rawSelected.length === 0) return [];
  const validKeys = new Set(options.map((opt) => opt.key));
  const filtered = rawSelected.filter((key) => validKeys.has(key));
  if (filtered.length === 0 || (options.length > 0 && filtered.length >= options.length)) {
    return null;
  }
  return filtered;
}

export function matchesSelectedCategories(
  category: string | null | undefined,
  selectedKeys: string[] | null,
): boolean {
  if (selectedKeys === null) return true;
  if (selectedKeys.length === 0) return false;
  return selectedKeys.includes(normalizeCategoryKey(category));
}
