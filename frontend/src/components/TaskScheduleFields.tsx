import type { MentorionLang } from "../i18n";
import type { SchedulePattern, TaskScheduleDraft } from "../utils/taskSchedule";
import { CustomDatePicker } from "./CustomDatePicker";
import { CustomSelect } from "./CustomSelect";

interface TaskScheduleFieldsProps {
  value: TaskScheduleDraft;
  onChange: (patch: Partial<TaskScheduleDraft>) => void;
  lang: MentorionLang;
}

const LABEL_CLS = "block text-xs font-semibold text-zinc-500 uppercase tracking-wider";
const TIME_CLS =
  "w-1/2 px-3 py-2.5 border border-zinc-200 rounded-xl text-sm bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none";

/** Type, pattern, date and time; shared by the New Task page and the note reader's dialog. */
export function TaskScheduleFields({ value, onChange, lang }: TaskScheduleFieldsProps) {
  const zh = lang === "zh-Hant";
  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="space-y-2">
          <label className={LABEL_CLS}>Task Type</label>
          <CustomSelect
            value={value.type}
            onChange={(val) => onChange({ type: val as "new" | "practice" })}
            options={[
              { value: "new", label: "New (Spaced Repetition)" },
              { value: "practice", label: "Practice (Single Session)" },
            ]}
          />
        </div>

        <div className="space-y-2">
          <label className={LABEL_CLS}>Pattern</label>
          <CustomSelect
            value={value.pattern}
            disabled={value.type === "practice"}
            onChange={(val) => onChange({ pattern: val as SchedulePattern })}
            options={[
              { value: "A", label: "Pattern A · 2ⁿ days (1, 2, 4, 8…)" },
              { value: "B", label: "Pattern B · 3ⁿ days (1, 3, 9, 27…)" },
              { value: "C", label: "Pattern C · FSRS Adaptive" },
            ]}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
        <div className="space-y-2">
          <label className={LABEL_CLS}>{zh ? "開始複習日期" : "Start Date"}</label>
          <CustomDatePicker
            value={value.firstDate}
            onChange={(firstDate) => onChange({ firstDate })}
            lang={lang}
          />
        </div>

        <div className="space-y-2 flex flex-col justify-end">
          <label className="flex items-center gap-2.5 pb-2.5 text-sm font-medium text-zinc-700 cursor-pointer">
            <input
              type="checkbox"
              checked={value.isAllDay}
              onChange={(e) => onChange({ isAllDay: e.target.checked })}
              className="w-4 h-4 accent-zinc-950 rounded"
            />
            <span>{zh ? "全天日程" : "All Day"}</span>
          </label>

          {!value.isAllDay && (
            <div className="flex items-center space-x-2">
              <input
                type="time"
                value={value.startTime}
                onChange={(e) => onChange({ startTime: e.target.value })}
                className={TIME_CLS}
              />
              <span className="text-zinc-400">–</span>
              <input
                type="time"
                value={value.endTime}
                onChange={(e) => onChange({ endTime: e.target.value })}
                className={TIME_CLS}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
