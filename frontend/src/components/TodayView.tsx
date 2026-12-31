import { CalendarDays, ChevronRight, Shuffle } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { StatsResponse, Task } from "../types";
import { toLocalDateStr } from "../utils/date";
import { getMasteryDotMeta } from "../utils/questionMeta";
import { tagLabel, tagText, UNTAGGED_KEY } from "../utils/tags";

interface TodayViewProps {
  /** False when the tasks could not be read. */
  loaded: boolean;
  onRetry: () => void;
  tasks: Task[];
  stats: StatsResponse | null;
  lang: MentorionLang;
  onOpenTask: (task: Task) => void;
  onOpenPractice: () => void;
  onOpenCalendar: (date: string) => void;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The phone's first page: what is due, one tap from starting. The desktop keeps the cover page. */
export function TodayView({ loaded, onRetry, tasks, stats, lang, onOpenTask, onOpenPractice, onOpenCalendar }: TodayViewProps) {
  const zh = lang === "zh-Hant";
  const today = toLocalDateStr();
  const pending = tasks.filter((t) => !t.is_completed && !t.is_archived);
  const due = pending
    .filter((t) => t.scheduled_date <= today)
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || a.id - b.id);
  const later = pending.length - due.length;
  const now = new Date();
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() + i);
    const key = toLocalDateStr(date);
    const dayTasks = tasks.filter((t) => !t.is_archived && t.scheduled_date === key);
    const open = dayTasks.some((t) => !t.is_completed);
    const dot = dayTasks.length === 0 ? "" : !open ? "bg-emerald-700" : key < today ? "bg-rose-700" : "bg-zinc-900";
    return { key, date, count: dayTasks.length, dot };
  });

  const kind = (t: Task) => {
    if (t.type === "practice") return zh ? "練習" : "Practice";
    if (t.type === "new" || t.revision_number === 0) return zh ? "首次學習" : "First study";
    return zh ? `第 ${t.revision_number} 次複習` : `Review #${t.revision_number}`;
  };

  if (!loaded) {
    return (
      <div className="space-y-4 text-left" role="alert">
        <h1 className="text-2xl font-bold font-display text-zinc-950">{zh ? "讀不到今天的任務" : "Could not load today's tasks"}</h1>
        <p className="text-sm text-zinc-600">{zh ? "請確認電腦開著、Mentorion 正在執行。" : "Check that the computer is on and Mentorion is running."}</p>
        <button type="button" onClick={onRetry} className="min-h-11 rounded-xl bg-zinc-950 px-5 text-sm font-medium text-white">
          {zh ? "再試一次" : "Try again"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5 text-left mentorion-view-enter" id="view-today">
      <div className="flex items-start justify-between gap-3">
        <div>
        <h1 className="text-2xl font-bold font-display text-zinc-950">
          {due.length > 0 ? (zh ? `今天有 ${due.length} 項` : `${due.length} due today`) : zh ? "今天沒有到期的複習" : "Nothing due today"}
        </h1>
        <p className="mt-1 text-xs text-zinc-500">
          {new Date().toLocaleDateString(zh ? "zh-TW" : "en", { month: "long", day: "numeric", weekday: "long" })}
        </p>
        </div>
        <button type="button" onClick={() => onOpenCalendar(today)} aria-label={zh ? "打開月曆" : "Open the calendar"} className="-mr-2 p-3 text-zinc-900">
          <CalendarDays size={22} />
        </button>
      </div>

      <div className="grid grid-cols-7 text-center">
        {week.map(({ key, date, count, dot }) => (
          <button
            key={key}
            type="button"
            onClick={() => onOpenCalendar(key)}
            aria-label={`${date.toLocaleDateString(zh ? "zh-TW" : "en", { month: "long", day: "numeric" })}${zh ? `，${count} 項` : `, ${count} tasks`}`}
            className="flex min-h-14 flex-col items-center justify-between"
          >
            <span className="text-xs text-zinc-500">{date.toLocaleDateString(zh ? "zh-TW" : "en", { weekday: "narrow" })}</span>
            <span className={`flex size-8 items-center justify-center rounded-full text-sm font-medium ${key === today ? "bg-zinc-950 text-white" : "text-zinc-800"}`}>
              {date.getDate()}
            </span>
            <span className={`size-1.5 rounded-full ${dot}`} />
          </button>
        ))}
      </div>

      {due.length > 0 && (
        <ul className="max-h-[44dvh] divide-y divide-zinc-200 overflow-y-auto border-y border-zinc-200">
          {due.map((t) => {
            const late = daysBetween(t.scheduled_date, today);
            const mastery = getMasteryDotMeta(t.mastery_level ?? 0, lang);
            return (
              <li key={t.id}>
                <button type="button" onClick={() => onOpenTask(t)} className="flex w-full items-center gap-3 py-4 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-base font-semibold leading-snug text-zinc-950">{t.note_title}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500">
                      {late > 0 && (
                        <span className="font-medium text-rose-700">{zh ? `逾期 ${late} 天` : `${late}d overdue`}</span>
                      )}
                      <span>{kind(t)}</span>
                      <span className={mastery.textClass}>{mastery.label}</span>
                      <span className="truncate">{tagText(t.note_tags, lang, tagLabel(UNTAGGED_KEY, lang))}</span>
                    </span>
                  </span>
                  <ChevronRight size={18} className="shrink-0 text-zinc-400" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <button
        type="button"
        onClick={onOpenPractice}
        className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-medium ${
          due.length > 0 ? "border border-zinc-300 bg-white text-zinc-900" : "bg-zinc-950 text-white"
        }`}
      >
        <Shuffle size={16} />
        {zh ? "綜合練習" : "Mixed practice"}
      </button>

      <dl className="grid grid-cols-3 gap-3 text-center">
        {[
          [zh ? "今日學習量" : "Today", `${stats?.todayStudyLoad?.points ?? 0} pt`],
          [zh ? "連續天數" : "Streak", String(stats?.currentStreak ?? 0)],
          [zh ? "之後待複習" : "Coming up", String(later)],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse">
            <dt className="mt-0.5 text-xs text-zinc-500">{label}</dt>
            <dd className="text-lg font-semibold text-zinc-950">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
