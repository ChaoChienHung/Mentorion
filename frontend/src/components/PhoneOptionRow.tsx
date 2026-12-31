export interface PhoneOption {
  key: string;
  label: string;
  /** Small number after the label, e.g. how many questions it covers. */
  count?: number;
  selected: boolean;
  onSelect: () => void;
}

/** One attribute on one line: its name on the left, choices to swipe through on the right. */
export function PhoneOptionRow({ label, options, multiple = false }: { label: string; options: PhoneOption[]; multiple?: boolean }) {
  return (
    <div className="flex h-15 items-center md:h-auto md:py-2.5">
      <span className="w-14 shrink-0 text-sm text-zinc-500">{label}</span>
      <div role="group" aria-label={label} className="-mr-5 flex min-w-0 flex-1 gap-2 overflow-x-auto pr-5 md:mr-0 md:flex-wrap md:pr-0 [scrollbar-width:none]">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            role={multiple ? "checkbox" : "radio"}
            aria-checked={o.selected}
            onClick={o.onSelect}
            className={`h-10 shrink-0 cursor-pointer whitespace-nowrap rounded-full px-4 text-sm font-medium transition-colors ${
              o.selected ? "bg-zinc-950 text-white" : "bg-zinc-100 text-zinc-700"
            }`}
          >
            {o.label}
            {o.count !== undefined && <span className="ml-1.5 text-xs opacity-70">{o.count}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
