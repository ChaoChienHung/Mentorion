interface TagBarChartProps {
  title: string;
  note: string;
  data: { name: string; value: number }[];
  formatValue: (value: number) => string;
  emptyText: string;
}

/** Horizontal bars, longest first. Tags overlap, so it shows amounts and never shares of a whole. */
export function TagBarChart({ title, note, data, formatValue, emptyText }: TagBarChartProps) {
  const rows = data
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const max = rows[0]?.value ?? 0;

  return (
    <div className="bg-white rounded-3xl border border-zinc-200/75 p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] text-left">
      <h4 className="font-bold text-zinc-900 text-sm font-display">{title}</h4>
      <p className="text-[11px] text-zinc-400 mt-0.5">{note}</p>

      {rows.length === 0 ? (
        <p className="text-zinc-400 text-xs text-center py-14">{emptyText}</p>
      ) : (
        <ul className="mt-5 space-y-3">
          {rows.map((item) => (
            <li key={item.name} className="space-y-1.5 text-xs">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium text-zinc-800 break-words min-w-0">{item.name}</span>
                <span className="shrink-0 font-mono font-semibold text-zinc-900 tabular-nums">
                  {formatValue(item.value)}
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-100 overflow-hidden" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-zinc-950"
                  style={{ width: `${(item.value / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
