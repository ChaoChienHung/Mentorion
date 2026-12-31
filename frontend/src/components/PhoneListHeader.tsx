import type { ReactNode } from "react";
import { Search, SlidersHorizontal } from "lucide-react";
import type { MentorionLang } from "../i18n";

/** Top of a list on a phone, three lines: title and actions, search and filter button, count. */
export function PhoneListHeader({
  title,
  actions,
  search,
  onSearch,
  placeholder,
  filterCount,
  onOpenFilters,
  count,
  countAction,
  lang,
}: {
  /** Left out when a bar above already names the page. */
  title?: string;
  actions?: ReactNode;
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  filterCount: number;
  onOpenFilters: () => void;
  count: string;
  countAction?: ReactNode;
  lang: MentorionLang;
}) {
  const zh = lang === "zh-Hant";
  return (
    <div className="space-y-2.5">
      {title && (
        <div className="flex min-h-11 items-center justify-between gap-3">
          <h1 className="text-2xl font-bold font-display text-zinc-950">{title}</h1>
          <div className="flex items-center gap-1">{actions}</div>
        </div>
      )}
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="h-11 w-full rounded-xl bg-zinc-100 pl-10 pr-3 focus:outline-2 focus:outline-zinc-900"
          />
        </div>
        <button
          type="button"
          onClick={onOpenFilters}
          className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-sm font-medium ${
            filterCount > 0 ? "bg-zinc-950 text-white" : "bg-zinc-100 text-zinc-800"
          }`}
        >
          <SlidersHorizontal size={15} />
          {zh ? "篩選" : "Filter"}
          {filterCount > 0 && <span>{filterCount}</span>}
        </button>
      </div>
      <div className="flex min-h-9 items-center justify-between gap-3 text-xs text-zinc-500">
        <span className="min-w-0 truncate">{count}</span>
        {countAction}
      </div>
    </div>
  );
}

/** The two buttons under a filter sheet. */
export function FilterSheetFooter({
  onClear,
  onDone,
  resultLabel,
  lang,
}: {
  onClear: () => void;
  onDone: () => void;
  resultLabel: string;
  lang: MentorionLang;
}) {
  return (
    <div className="flex gap-2.5">
      <button type="button" onClick={onClear} className="min-h-11 rounded-xl border border-zinc-300 px-4 text-sm font-medium text-zinc-800">
        {lang === "zh-Hant" ? "清除篩選" : "Clear"}
      </button>
      <button type="button" onClick={onDone} className="min-h-11 flex-1 rounded-xl bg-zinc-950 px-4 text-sm font-medium text-white">
        {resultLabel}
      </button>
    </div>
  );
}

export function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-3 text-sm">
      <span className="w-16 shrink-0 text-zinc-500">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
