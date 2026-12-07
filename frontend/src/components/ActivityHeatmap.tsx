import { useMemo, useState } from "react";
import type { MentorionLang } from "../i18n";
import type { ActivityHeatmapDay } from "../types";
import { toLocalDateStr } from "../utils/date";

interface ActivityHeatmapProps {
  activityHeatmap: Record<string, ActivityHeatmapDay>;
  activeDays: number;
  currentStreak: number;
  maxStreak: number;
  lang: MentorionLang;
}

const ZH_MONTHS = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function getIntensityLevel(day?: ActivityHeatmapDay): 0 | 1 | 2 | 3 | 4 {
  if (!day || (day.total <= 0 && day.points <= 0)) return 0;
  if (day.total >= 7 || day.points >= 5.0) return 4;
  if (day.total >= 4 || day.points >= 3.0) return 3;
  if (day.total >= 2 || day.points >= 1.5) return 2;
  return 1;
}

const LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-zinc-100 border border-zinc-200/70",
  1: "bg-zinc-300 border border-zinc-300",
  2: "bg-zinc-500 border border-zinc-500",
  3: "bg-zinc-700 border border-zinc-700",
  4: "bg-zinc-950 border border-zinc-950",
};

export function ActivityHeatmap({
  activityHeatmap,
  activeDays,
  currentStreak,
  maxStreak,
  lang,
}: ActivityHeatmapProps) {
  const zh = lang === "zh-Hant";
  const todayStr = toLocalDateStr();
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  const { weeks, monthHeaders } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Start from the Sunday 52 weeks before this week's Sunday (53 columns total)
    const endSunday = new Date(today);
    endSunday.setDate(today.getDate() - today.getDay());
    const startDate = new Date(endSunday);
    startDate.setDate(endSunday.getDate() - 52 * 7);

    const weekCols: Array<Array<{ dateStr: string; inRange: boolean; month: number }>> = [];
    const cursor = new Date(startDate);
    for (let w = 0; w < 53; w++) {
      const col: Array<{ dateStr: string; inRange: boolean; month: number }> = [];
      for (let d = 0; d < 7; d++) {
        const dateStr = toLocalDateStr(cursor);
        const inRange = cursor.getTime() <= today.getTime();
        col.push({ dateStr, inRange, month: cursor.getMonth() });
        cursor.setDate(cursor.getDate() + 1);
      }
      weekCols.push(col);
    }

    const headers: Array<{ colIdx: number; label: string }> = [];
    let lastMonth = -1;
    let lastColIdx = -4;
    const monthNames = zh ? ZH_MONTHS : EN_MONTHS;
    weekCols.forEach((col, colIdx) => {
      const firstInRange = col.find((c) => c.inRange);
      if (!firstInRange) return;
      if (firstInRange.month !== lastMonth) {
        if (colIdx - lastColIdx >= 3) {
          headers.push({ colIdx, label: monthNames[firstInRange.month] });
          lastColIdx = colIdx;
        }
        lastMonth = firstInRange.month;
      }
    });

    return { weeks: weekCols, monthHeaders: headers };
  }, [zh]);

  const activeDayDetail = activityHeatmap[selectedDate];
  const detailTasks = activeDayDetail?.tasks ?? 0;
  const detailQuestions = activeDayDetail?.questions ?? 0;
  const detailPoints = activeDayDetail?.points ?? 0;

  return (
    <div className="bg-white rounded-2xl border border-zinc-200 p-7 text-left space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-100 pb-4">
        <div>
          <h4 className="font-bold text-zinc-950 text-base font-display">
            {zh ? "學習活躍度日曆（Activity Calendar）" : "Activity Calendar"}
          </h4>
          <p className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider mt-0.5">
            {zh
              ? "近一年每日完成任務與題目統計 · New/Revision = 1.0 pt | Practice = 0.5 pt"
              : "Past 365 days · Tasks & Quiz Attempts · New/Revision = 1.0 pt | Practice = 0.5 pt"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <span className="px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200 text-zinc-700">
            {zh ? `活躍 ${activeDays} 天` : `${activeDays} active days`}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-zinc-950 text-white">
            {zh ? `連續 ${currentStreak} 天` : `${currentStreak}d streak`}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200 text-zinc-700">
            {zh ? `最長 ${maxStreak} 天` : `max ${maxStreak}d`}
          </span>
        </div>
      </div>

      {/* Heatmap Matrix */}
      <div className="overflow-x-auto pb-1">
        <div className="inline-block min-w-max space-y-1.5">
          {/* Month labels row */}
          <div className="relative h-4 ml-7 text-[10px] font-mono text-zinc-400">
            {monthHeaders.map((m) => (
              <span
                key={`${m.colIdx}-${m.label}`}
                style={{ left: `${m.colIdx * 15}px` }}
                className="absolute top-0 whitespace-nowrap"
              >
                {m.label}
              </span>
            ))}
          </div>

          <div className="flex items-start gap-2">
            {/* Weekday axis */}
            <div className="grid grid-rows-7 gap-[3px] text-[10px] font-mono text-zinc-400 w-5 text-right pr-1 select-none">
              <span className="h-3 leading-3" />
              <span className="h-3 leading-3">{zh ? "一" : "M"}</span>
              <span className="h-3 leading-3" />
              <span className="h-3 leading-3">{zh ? "三" : "W"}</span>
              <span className="h-3 leading-3" />
              <span className="h-3 leading-3">{zh ? "五" : "F"}</span>
              <span className="h-3 leading-3" />
            </div>

            {/* 53 week columns */}
            <div className="flex gap-[3px]">
              {weeks.map((col, wIdx) => (
                <div key={wIdx} className="grid grid-rows-7 gap-[3px]">
                  {col.map((cell) => {
                    if (!cell.inRange) {
                      return <div key={cell.dateStr} className="w-3 h-3" />;
                    }
                    const dayData = activityHeatmap[cell.dateStr];
                    const level = getIntensityLevel(dayData);
                    const isSelected = selectedDate === cell.dateStr;
                    const tooltip = `${cell.dateStr} · ${dayData?.tasks ?? 0} ${
                      zh ? "項任務" : "tasks"
                    } · ${dayData?.questions ?? 0} ${
                      zh ? "題" : "qs"
                    } · ${(dayData?.points ?? 0).toFixed(1)} pts`;
                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        title={tooltip}
                        aria-label={tooltip}
                        onMouseEnter={() => setSelectedDate(cell.dateStr)}
                        onFocus={() => setSelectedDate(cell.dateStr)}
                        onClick={() => setSelectedDate(cell.dateStr)}
                        className={`w-3 h-3 rounded-[3px] transition-transform cursor-pointer ${LEVEL_CLASSES[level]} ${
                          isSelected ? "ring-1 ring-zinc-950 ring-offset-1" : ""
                        }`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Readout + Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
        <div className="font-mono text-zinc-600">
          <strong className="text-zinc-950">{selectedDate}</strong>
          {" · "}
          {zh
            ? `${detailTasks} 項完成任務 · ${detailQuestions} 題作答 · ${detailPoints.toFixed(1)} pts`
            : `${detailTasks} tasks · ${detailQuestions} questions · ${detailPoints.toFixed(1)} pts`}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
          <span>{zh ? "少" : "Less"}</span>
          {([0, 1, 2, 3, 4] as const).map((lvl) => (
            <span key={lvl} className={`w-3 h-3 rounded-[3px] ${LEVEL_CLASSES[lvl]}`} />
          ))}
          <span>{zh ? "多" : "More"}</span>
        </div>
      </div>
    </div>
  );
}
