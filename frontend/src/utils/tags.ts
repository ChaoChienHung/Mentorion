import { useSyncExternalStore } from "react";
import type { MentorionLang } from "../i18n";

/** Mirrors backend `schemas/tags.py`. */
export interface TagItem {
  id: string;
  labels: Record<string, string>;
  description: string;
  note_count: number;
}

export interface TagCatalog {
  /** true = the synced source defines the list; only these ids are accepted. */
  fixed: boolean;
  max_per_item: number;
  tags: TagItem[];
}

export interface TagFilterOption {
  key: string;
  count: number;
}

export const UNTAGGED_KEY = "__untagged__";
const MIXED_PRACTICE_KEY = "__practice__";

let catalog: TagCatalog = { fixed: false, max_per_item: 3, tags: [] };
const listeners = new Set<() => void>();

export function setTagCatalog(next: TagCatalog): void {
  catalog = next;
  listeners.forEach((notify) => notify());
}

export function useTagCatalog(): TagCatalog {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => catalog,
  );
}

export function tagLabel(id: string, lang: MentorionLang): string {
  const zh = lang === "zh-Hant";
  if (id === UNTAGGED_KEY) return zh ? "未加標籤" : "Untagged";
  if (id === MIXED_PRACTICE_KEY) return zh ? "綜合練習" : "Mixed practice";
  const labels = catalog.tags.find((t) => t.id === id)?.labels;
  return labels?.[lang] || labels?.en || id;
}

/** "推薦系統 · 強化學習"; `fallback` when there is no tag. */
export function tagText(
  tags: readonly string[] | null | undefined,
  lang: MentorionLang,
  fallback = "",
): string {
  return tags?.length ? tags.map((t) => tagLabel(t, lang)).join(" · ") : fallback;
}

/** Search text covering both the id and the shown label. */
export function tagSearchText(tags: readonly string[] | null | undefined, lang: MentorionLang): string {
  return (tags ?? []).map((t) => `${t} ${tagLabel(t, lang)}`).join(" ").toLowerCase();
}

export function buildTagFilterOptions(
  items: ReadonlyArray<{ tags?: string[] | null }>,
): TagFilterOption[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const key of item.tags?.length ? item.tags : [UNTAGGED_KEY]) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort(
      (a, b) =>
        Number(a.key === UNTAGGED_KEY) - Number(b.key === UNTAGGED_KEY) ||
        b.count - a.count ||
        a.key.localeCompare(b.key),
    );
}

export function resolveSelectedTags(
  rawSelected: string[] | null,
  options: ReadonlyArray<TagFilterOption>,
): string[] | null {
  if (rawSelected === null) return null;
  if (rawSelected.length === 0) return [];
  const validKeys = new Set(options.map((opt) => opt.key));
  const filtered = rawSelected.filter((key) => validKeys.has(key));
  if (filtered.length === 0 || filtered.length >= options.length) return null;
  return filtered;
}

/** An item matches when it has any of the selected tags. */
export function matchesSelectedTags(
  tags: readonly string[] | null | undefined,
  selectedKeys: string[] | null,
): boolean {
  if (selectedKeys === null) return true;
  return (tags?.length ? tags : [UNTAGGED_KEY]).some((t) => selectedKeys.includes(t));
}
