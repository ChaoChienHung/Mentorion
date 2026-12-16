import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { MentorionLang } from "../i18n";

export interface DonutSliceDatum {
  name: string;
  value: number;
  color: string;
}

export interface CategoryDonutChartProps {
  title: string;
  subtitle: string;
  data: DonutSliceDatum[];
  formatValue: (value: number) => string;
  emptyText: string;
  lang: MentorionLang;
}

/** Round shares to tenths using largest remainders, preserving a 100.0% total. */
function categoryPercentTenths(items: ReadonlyArray<{ value: number }>): number[] {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) return items.map(() => 0);
  const exact = items.map((item) => (item.value / total) * 1000);
  const rounded = exact.map(Math.floor);
  const order = exact
    .map((value, index) => ({ index, fraction: value - rounded[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  let remaining = 1000 - rounded.reduce((sum, value) => sum + value, 0);
  for (const item of order) {
    if (remaining <= 0) break;
    rounded[item.index] += 1;
    remaining -= 1;
  }
  return rounded;
}

export function CategoryDonutChart({
  title,
  subtitle,
  data,
  formatValue,
  emptyText,
  lang,
}: CategoryDonutChartProps) {
  const panelId = useId();
  const controlRef = useRef<HTMLDivElement>(null);
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [hoveredList, setHoveredList] = useState(false);
  const [pinnedList, setPinnedList] = useState(false);

  const listOpen = hoveredList || pinnedList;

  useEffect(() => {
    if (!pinnedList) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (controlRef.current && !controlRef.current.contains(event.target as Node)) {
        setPinnedList(false);
        setHoveredList(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [pinnedList]);

  const sorted = [...data]
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const chartData = sorted.map((item) => ({ ...item, fill: item.color }));
  const percentages = categoryPercentTenths(sorted);
  const summary = (index: number) =>
    `${formatValue(sorted[index].value)} · ${(percentages[index] / 10).toFixed(1)}%`;

  const activeName = hoveredName ?? selectedName;
  const detailIndex = activeName ? sorted.findIndex((item) => item.name === activeName) : -1;

  return (
    <div className="bg-white rounded-3xl border border-zinc-200/75 p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] text-left flex flex-col justify-between">
      <div>
        <h4 className="font-bold text-zinc-900 text-sm font-display">{title}</h4>
        <p className="text-[10px] text-zinc-400 uppercase font-semibold tracking-wider">{subtitle}</p>
      </div>

      <div className="h-52 flex items-center justify-center mt-3">
        {sorted.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={chartData}
                cx="50%"
                cy="50%"
                innerRadius={56}
                outerRadius={80}
                paddingAngle={3}
                dataKey="value"
                onMouseEnter={(_, index) => setHoveredName(sorted[index]?.name ?? null)}
                onMouseLeave={() => setHoveredName(null)}
                onClick={(_, index) => {
                  const item = sorted[index];
                  if (item) {
                    setSelectedName((prev) => (prev === item.name ? null : item.name));
                  }
                }}
              >
                {chartData.map((item) => (
                  <Cell key={item.name} fill={item.color} className="cursor-pointer outline-none" />
                ))}
              </Pie>
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const entry = payload[0]?.payload as DonutSliceDatum | undefined;
                  if (!entry) return null;
                  const index = sorted.findIndex((item) => item.name === entry.name);
                  if (index < 0) return null;
                  return (
                    <div className="bg-zinc-900 text-zinc-50 rounded-xl px-3 py-2 shadow-lg text-xs max-w-[240px] pointer-events-none">
                      <div className="flex items-start gap-2">
                        <span
                          className="w-2 h-2 rounded-full shrink-0 mt-1"
                          style={{ backgroundColor: entry.color }}
                          aria-hidden="true"
                        />
                        <strong className="font-semibold break-words">{entry.name}</strong>
                      </div>
                      <div className="font-mono text-zinc-300 mt-0.5 pl-4">{summary(index)}</div>
                    </div>
                  );
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        ) : (
          <div className="text-zinc-400 text-xs py-10">{emptyText}</div>
        )}
      </div>

      {sorted.length > 0 && (
        <div
          ref={controlRef}
          className="relative mt-2 flex justify-center"
          onMouseEnter={() => setHoveredList(true)}
          onMouseLeave={() => setHoveredList(false)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setHoveredList(false);
              setPinnedList(false);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setHoveredList(false);
              setPinnedList(false);
            }
          }}
        >
          <button
            type="button"
            aria-expanded={listOpen}
            aria-controls={panelId}
            onClick={() => {
              setPinnedList((prev) => {
                if (prev) {
                  setHoveredList(false);
                  return false;
                }
                return true;
              });
            }}
            className={`inline-flex items-center gap-1.5 min-h-[34px] rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              pinnedList
                ? "border-zinc-900 bg-zinc-950 text-white"
                : "border-zinc-200 bg-zinc-50 hover:border-zinc-900 hover:bg-white text-zinc-800"
            }`}
          >
            <span>
              {lang === "zh-Hant"
                ? `分類明細 (${sorted.length})`
                : `Category Breakdown (${sorted.length})`}
            </span>
            <ChevronDown
              size={13}
              className={`transition-transform ${listOpen ? "rotate-180" : ""}`}
            />
          </button>

          {listOpen && (
            <div className="absolute top-full left-1/2 -translate-x-1/2 pt-1.5 z-40">
              <div
                id={panelId}
                role="region"
                aria-label={title}
                className="w-[min(23rem,calc(100vw-3rem))] max-h-72 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-xl"
              >
                {sorted.map((item, index) => {
                  const isHighlighted = selectedName === item.name || hoveredName === item.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onMouseEnter={() => setHoveredName(item.name)}
                      onMouseLeave={() => setHoveredName(null)}
                      onClick={() =>
                        setSelectedName((prev) => (prev === item.name ? null : item.name))
                      }
                      className={`grid grid-cols-[0.625rem_minmax(0,1fr)_auto] items-center gap-2.5 w-full rounded-xl px-2.5 py-2 text-xs text-left transition-colors cursor-pointer ${
                        isHighlighted ? "bg-zinc-100" : "hover:bg-zinc-50"
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                        aria-hidden="true"
                      />
                      <span className="break-words text-zinc-800 font-medium">{item.name}</span>
                      <span className="whitespace-nowrap font-mono font-semibold text-zinc-600 tabular-nums">
                        {summary(index)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <p
        className="mt-2.5 min-h-[1.25rem] text-center text-xs text-zinc-500 flex items-center justify-center gap-1.5"
        role="status"
        aria-live="polite"
      >
        {detailIndex >= 0 ? (
          <>
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: sorted[detailIndex].color }}
              aria-hidden="true"
            />
            <span
              className="truncate max-w-full"
              title={`${sorted[detailIndex].name}: ${summary(detailIndex)}`}
            >
              <span className="font-medium text-zinc-800">{sorted[detailIndex].name}</span>
              {lang === "zh-Hant" ? "：" : ": "}
              <span className="font-mono">{summary(detailIndex)}</span>
            </span>
          </>
        ) : (
          "\u00a0"
        )}
      </p>
    </div>
  );
}
