import {
  Calendar as CalendarIcon,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
} from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { Task } from "../types";
import { getCategorySuffix } from "../utils/category";
import { toLocalDateStr } from "../utils/date";

export interface CalendarScheduleViewProps {
  tasks: Task[];
  currentCalendarDate: Date;
  onChangeCalendarDate: (next: Date) => void;
  monthDays: { date: Date; isCurrentMonth: boolean }[];
  selectedDateStr: string;
  onSelectDateStr: (iso: string) => void;
  selectedDateTasks: Task[];
  hideCompleted: boolean;
  onToggleHideCompleted: () => void;
  lang: MentorionLang;
  onClearCompleted: () => void;
  onOpenRevisionCard: (task: Task) => void;
  onCompleteTask: (task: Task) => void;
  onUncompleteTask: (taskId: number) => void;
  onGoToAddTask: () => void;
}

export function CalendarScheduleView({
  tasks,
  currentCalendarDate,
  onChangeCalendarDate,
  monthDays,
  selectedDateStr,
  onSelectDateStr,
  selectedDateTasks,
  hideCompleted,
  onToggleHideCompleted,
  lang,
  onClearCompleted,
  onOpenRevisionCard,
  onCompleteTask,
  onUncompleteTask,
  onGoToAddTask,
}: CalendarScheduleViewProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-left mentorion-view-enter" id="view-calendar">
      {/* Left Column Calendar Grid */}
      <div className="lg:col-span-2 bg-white rounded-3xl border border-zinc-200/75 p-3.5 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4 sm:space-y-6">
        {/* Header Controls */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-zinc-100 text-zinc-900 border border-zinc-200/75 rounded-xl">
              <CalendarIcon size={18} />
            </div>
            <div>
              <h3 className="font-bold text-zinc-900 text-sm font-display">
                {currentCalendarDate.toLocaleString("zh-TW", { year: "numeric", month: "long" })}
              </h3>
              <span className="text-[10px] text-zinc-400 font-semibold uppercase tracking-wider block">
                Interactive Review Schedule
              </span>
            </div>
          </div>

          <div className="flex items-center space-x-1.5">
            <button
              type="button"
              onClick={() => {
                const newDate = new Date(currentCalendarDate);
                newDate.setMonth(newDate.getMonth() - 1);
                onChangeCalendarDate(newDate);
              }}
              aria-label={lang === "zh-Hant" ? "上一個月" : "Previous month"}
              className="p-1.5 border border-zinc-200/80 hover:bg-zinc-50 rounded-lg transition-all text-zinc-500 cursor-pointer"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => {
                const today = new Date();
                onChangeCalendarDate(today);
                onSelectDateStr(toLocalDateStr(today));
              }}
              className="px-3 py-1.5 border border-zinc-200/80 hover:bg-zinc-50 rounded-lg text-xs font-semibold transition-all text-zinc-700 cursor-pointer"
            >
              {lang === "zh-Hant" ? "今天" : "Today"}
            </button>
            <button
              type="button"
              onClick={() => {
                const newDate = new Date(currentCalendarDate);
                newDate.setMonth(newDate.getMonth() + 1);
                onChangeCalendarDate(newDate);
              }}
              aria-label={lang === "zh-Hant" ? "下一個月" : "Next month"}
              className="p-1.5 border border-zinc-200/80 hover:bg-zinc-50 rounded-lg transition-all text-zinc-500 cursor-pointer"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>

        {/* Weekday labels */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center font-semibold text-xs sm:text-sm text-zinc-500">
          {["日", "一", "二", "三", "四", "五", "六"].map((day, idx) => (
            <div key={idx} className={idx === 0 || idx === 6 ? "text-zinc-900" : ""}>
              {day}
            </div>
          ))}
        </div>

        {/* Calendar Day cells */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2.5">
          {monthDays.map(({ date, isCurrentMonth }, idx) => {
            const dateStr = toLocalDateStr(date);
            const dateTasks = tasks
              .filter((t) => t.scheduled_date === dateStr)
              .sort((a, b) => Number(a.is_completed) - Number(b.is_completed) || a.id - b.id);
            const isSelected = selectedDateStr === dateStr;
            const isToday = dateStr === toLocalDateStr();

            let dayPointsVal = 0;
            dateTasks.forEach((t) => {
              if (t.is_completed) {
                if (t.type === "new") dayPointsVal += 1.0;
                else if (t.type === "practice") dayPointsVal += 0.5;
              }
            });

            const goalMet = dayPointsVal >= 5.0;
            const visibleDayTasks = hideCompleted ? dateTasks.filter((t) => !t.is_completed) : dateTasks;
            const hasTasks = visibleDayTasks.length > 0;

            return (
              <button
                type="button"
                key={idx}
                onClick={() => onSelectDateStr(dateStr)}
                className={`min-h-[58px] sm:min-h-[96px] min-w-0 w-full overflow-hidden p-1 sm:p-2.5 rounded-xl sm:rounded-2xl border flex flex-col justify-between items-stretch text-left transition-all cursor-pointer ${
                  isSelected
                    ? "border-zinc-950 bg-zinc-50 ring-1 ring-zinc-950"
                    : "border-zinc-200/80 hover:border-zinc-400 hover:bg-zinc-50"
                } ${isCurrentMonth ? "bg-white text-zinc-900" : "bg-zinc-50/70 text-zinc-300"}`}
              >
                <div className="flex justify-between items-center w-full min-w-0 gap-0.5">
                  <span
                    className={`text-xs sm:text-sm font-semibold px-1 sm:px-2 py-0.5 rounded-full font-mono tabular-nums leading-tight ${
                      isToday
                        ? "bg-zinc-950 text-white"
                        : isSelected
                          ? "text-zinc-950 font-bold"
                          : isCurrentMonth
                            ? "text-zinc-700"
                            : "text-zinc-300"
                    }`}
                  >
                    {date.getDate()}
                  </span>

                  {hasTasks && (
                    <span
                      className={`hidden sm:inline-block w-2 h-2 rounded-full shrink-0 ${
                        goalMet ? "bg-zinc-950" : "bg-zinc-400"
                      }`}
                    />
                  )}
                </div>

                {/* Desktop task pills */}
                <div className="hidden sm:block mt-1.5 w-full min-w-0 space-y-1 text-xs font-medium">
                  {visibleDayTasks.slice(0, 2).map((t, tid) => (
                    <div
                      key={tid}
                      className={`w-full min-w-0 px-1.5 py-0.5 rounded truncate border ${
                        t.is_completed
                          ? "bg-zinc-100 text-zinc-400 border-zinc-200 line-through"
                          : "bg-zinc-100 text-zinc-900 border-zinc-200"
                      }`}
                    >
                      {t.note_title}
                    </div>
                  ))}
                  {visibleDayTasks.length > 2 && (
                    <div className="text-[11px] text-zinc-400 text-center font-medium">
                      + {visibleDayTasks.length - 2}
                    </div>
                  )}
                </div>

                {/* Compact mobile indicators (prevents two-digit date clipping at 375px) */}
                <div className="flex sm:hidden items-center gap-0.5 mt-1 px-0.5 min-h-[6px]">
                  {visibleDayTasks.slice(0, 3).map((t, tid) => (
                    <span
                      key={tid}
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        t.is_completed ? "bg-zinc-300" : "bg-zinc-900"
                      }`}
                    />
                  ))}
                  {visibleDayTasks.length > 3 && (
                    <span className="text-[9px] font-mono leading-none text-zinc-500">+</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Column: Daily Schedule Details & Complete checklist */}
      <div className="space-y-6">
        <div className="bg-white rounded-3xl border border-zinc-200/75 p-6 sm:p-7 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-5">
          <div className="flex flex-wrap justify-between items-center gap-3 border-b border-zinc-200/80 pb-4">
            <div className="min-w-[9rem]">
              <h4 className="font-bold text-zinc-950 text-base">
                {selectedDateStr} 排程任務
              </h4>
              <span className="text-xs text-zinc-500">
                該日共有 {selectedDateTasks.length} 個排定項目
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onToggleHideCompleted}
                aria-pressed={hideCompleted}
                title={lang === "zh-Hant" ? "只隱藏顯示，不刪除任何資料" : "Display only; nothing is deleted"}
                className={`px-2.5 py-1 border text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                  hideCompleted
                    ? "bg-zinc-950 text-white border-zinc-950"
                    : "bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 border-zinc-200"
                }`}
              >
                {hideCompleted
                  ? lang === "zh-Hant" ? "顯示已完成" : "Show completed"
                  : lang === "zh-Hant" ? "隱藏已完成" : "Hide completed"}
              </button>
              <button
                type="button"
                onClick={onClearCompleted}
                className="px-2.5 py-1 bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 border border-zinc-200 text-[11px] font-medium rounded-md transition-colors cursor-pointer shrink-0"
              >
                清除已完成
              </button>
            </div>
          </div>

          {/* Daily schedule items list */}
          <div className="space-y-3 max-h-[420px] overflow-y-auto">
            {selectedDateTasks.length > 0 ? (
              selectedDateTasks.map((t) => (
                <div
                  key={t.id}
                  className={`p-4 rounded-xl border transition-all flex flex-col justify-between overflow-hidden ${
                    t.is_completed
                      ? "bg-zinc-50 border-zinc-200/70"
                      : "bg-white border-zinc-200 hover:border-zinc-400"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div
                      onClick={() => onOpenRevisionCard(t)}
                      className="space-y-1.5 flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center space-x-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-zinc-100 text-zinc-800">
                          {t.type === "new" ? "New" : t.type === "practice" ? "Practice" : `Revision #${t.revision_number}`}
                        </span>
                        <span className="text-xs text-zinc-500 font-medium" title={t.note_category}>
                          {getCategorySuffix(t.note_category)}
                        </span>
                      </div>
                      <h5 className={`font-semibold text-zinc-950 text-sm truncate ${t.is_completed ? "line-through text-zinc-400" : ""}`}>
                        {t.note_title}
                      </h5>
                      <div className="flex items-center space-x-1.5 text-xs text-zinc-400">
                        <Clock size={12} />
                        <span>{t.time_start ? `${t.time_start} - ${t.time_end}` : "All Day"}</span>
                      </div>
                    </div>

                    {t.is_completed ? (
                      <button
                        type="button"
                        onClick={() => onUncompleteTask(t.id)}
                        className="p-1.5 shrink-0 text-white bg-zinc-950 rounded-lg hover:bg-zinc-700 transition-colors cursor-pointer"
                        title="取消完成"
                      >
                        <Check size={14} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onCompleteTask(t)}
                        className="p-1.5 shrink-0 text-zinc-400 hover:text-zinc-950 bg-white hover:bg-zinc-100 border border-zinc-200 hover:border-zinc-900 rounded-lg transition-colors cursor-pointer"
                        title="標記完成"
                      >
                        <Check size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-8 text-zinc-400 text-xs space-y-2">
                <CalendarDays size={32} className="mx-auto opacity-40 text-zinc-400" />
                <p>今日無排定學習或複習任務</p>
                <button
                  type="button"
                  onClick={onGoToAddTask}
                  className="text-zinc-900 font-semibold hover:underline cursor-pointer"
                >
                  + 新增今日任務
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
