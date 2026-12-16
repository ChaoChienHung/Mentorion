import { useState } from "react";
import { CalendarCheck, Loader2, Settings2, X } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import type { MentorionLang } from "../i18n";
import type { DailyModeSettings, DailyModeStatus } from "../types";
import { CustomDatePicker } from "./CustomDatePicker";
import { ModalShell } from "./ModalShell";

// Daily Study Mode (每日學習模式) UI. All counting and debt math lives in the
// backend (`GET/PUT /api/daily-mode`); these components only render it.

const COPY = {
  "zh-Hant": {
    title: "每日學習模式",
    off: "未開啟",
    upcoming: (d: string) => `將於 ${d} 開始`,
    ended: (d: string) => `已於 ${d} 結束`,
    today: "選修推進學分",
    remainingToday: (n: number) => `今天還差 ${n} pt 推進學分`,
    todayDone: "今天的推進學分已達標",
    debtSummary: (n: number) => `累積欠債 ${n} pt`,
    debtHint: "點日期，到「新增任務」把 new task（+2 pt）排到那一天完成，或在該日完成 ≥25 題練習（+1 pt）補上。",
    addTask: "新增任務",
    settings: "設定",
    enable: "開啟每日學習模式",
    enableHint: "選修推進學分制：New +2 pt、單次完成 ≥25 題的 Practice +1 pt（預設每日 10 pt）。Revision 與 <25 題 Practice 歸入必修鞏固學分，不抵本目標。",
    startDate: "開始日期",
    endDate: "結束日期",
    noEnd: "不設結束日",
    dailyTarget: "每日目標 (pt)",
    save: "儲存",
    cancel: "取消",
    more: (n: number) => `還有 ${n} 天`,
    saveFailed: "儲存失敗",
  },
  en: {
    title: "Daily Study Mode",
    off: "Off",
    upcoming: (d: string) => `Starts ${d}`,
    ended: (d: string) => `Ended ${d}`,
    today: "Elective credits",
    remainingToday: (n: number) => `${n} pt left today`,
    todayDone: "Today's credit goal met",
    debtSummary: (n: number) => `${n} pt owed`,
    debtHint: "Pick a day to schedule a new task (+2 pt) or log a ≥25-question practice (+1 pt) on that date to pay it back.",
    addTask: "New Task",
    settings: "Settings",
    enable: "Enable Daily Study Mode",
    enableHint: "Elective credit goal: New = +2 pt, Practice (≥25 questions) = +1 pt (default 10 pt/day). Revisions & short practice (<25) count as Core credits instead.",
    startDate: "Start date",
    endDate: "End date",
    noEnd: "No end date",
    dailyTarget: "Daily goal (pt)",
    save: "Save",
    cancel: "Cancel",
    more: (n: number) => `+${n} more days`,
    saveFailed: "Save failed",
  },
} as const;

function shortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}`;
}

interface SidebarCardProps {
  status: DailyModeStatus | null;
  lang: MentorionLang;
  onOpenSettings: () => void;
}

export function DailyModeSidebarCard({ status, lang, onOpenSettings }: SidebarCardProps) {
  const t = COPY[lang];
  const phase = status?.phase ?? "off";
  const pct =
    status && status.today_target > 0
      ? Math.min(100, Math.round((status.today_completed / status.today_target) * 100))
      : 0;

  return (
    <div className="px-4 py-3.5 rounded-xl bg-zinc-900/75 border border-zinc-800/80 text-[13px] space-y-2.5" id="daily-mode-card">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium text-zinc-300">
          <CalendarCheck size={15} strokeWidth={1.75} />
          {t.title}
        </span>
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={t.settings}
          className="p-1 rounded-md text-zinc-500 hover:text-zinc-100 hover:bg-white/6 transition-colors cursor-pointer"
        >
          <Settings2 size={15} />
        </button>
      </div>

      {phase === "off" && (
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full text-left text-xs text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
        >
          {t.off}
        </button>
      )}
      {phase === "upcoming" && status && (
        <p className="text-xs text-zinc-400">{t.upcoming(status.settings.start_date)}</p>
      )}
      {phase === "ended" && status && (
        <p className="text-xs text-zinc-400">{t.ended(status.settings.end_date ?? "")}</p>
      )}

      {phase === "active" && status && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-zinc-300">
            <span>{t.today}</span>
            <span className="font-mono text-white font-semibold tabular-nums">
              {status.today_completed} / {status.today_target} pt
            </span>
          </div>
          <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
            <div className="h-full bg-white transition-all duration-300" style={{ width: `${pct}%` }} />
          </div>
          <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
            {status.today_new_count ?? 0} New (×2) · {status.today_qualifying_practice_count ?? 0} Prac≥{status.practice_min_questions ?? 25} (×1)
          </div>
        </div>
      )}

    </div>
  );
}

interface BannerProps {
  status: DailyModeStatus | null;
  lang: MentorionLang;
  onScheduleOn: (isoDate: string) => void;
}

const MAX_DEBT_CHIPS = 7;

export function DailyModeBanner({ status, lang, onScheduleOn }: BannerProps) {
  const t = COPY[lang];
  if (!status || (status.phase !== "active" && status.phase !== "ended")) return null;
  const owesToday = status.phase === "active" && status.today_remaining > 0;
  if (!owesToday && status.debt === 0) return null;

  const chips = status.debt_days.slice(0, MAX_DEBT_CHIPS);
  const hidden = status.debt_days.length - chips.length;

  return (
    <div
      className="mb-8 bg-zinc-100 border border-zinc-300 rounded-2xl px-5 py-4 space-y-3"
      role="status"
      id="daily-mode-banner"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 text-sm text-zinc-800 min-w-0">
          <CalendarCheck size={18} className="text-zinc-900 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-semibold">{t.title}</span>
            <span className="text-zinc-400 mx-1.5">·</span>
            <span>
              {status.phase === "active"
                ? owesToday
                  ? t.remainingToday(status.today_remaining)
                  : t.todayDone
                : t.ended(status.settings.end_date ?? "")}
            </span>
            {status.debt > 0 && (
              <>
                <span className="text-zinc-400 mx-1.5">·</span>
                <span className="font-semibold">{t.debtSummary(status.debt)}</span>
              </>
            )}
          </div>
        </div>
        {owesToday && (
          <button
            type="button"
            onClick={() => onScheduleOn(status.today)}
            className="text-xs font-semibold text-zinc-950 underline underline-offset-4 cursor-pointer shrink-0"
          >
            {t.addTask} →
          </button>
        )}
      </div>

      {chips.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {chips.map((day) => (
              <button
                key={day.date}
                type="button"
                onClick={() => onScheduleOn(day.date)}
                title={`${day.date}: ${day.completed} / ${day.target} pt`}
                className="px-2.5 py-1 rounded-lg bg-white border border-zinc-300 hover:border-zinc-900 text-xs font-mono text-zinc-800 transition-colors cursor-pointer"
              >
                {shortDate(day.date)} −{day.shortfall} pt
              </button>
            ))}
            {hidden > 0 && <span className="px-1 py-1 text-xs text-zinc-500">{t.more(hidden)}</span>}
          </div>
          <p className="text-xs text-zinc-500">{t.debtHint}</p>
        </div>
      )}
    </div>
  );
}

interface SettingsModalProps {
  open: boolean;
  status: DailyModeStatus | null;
  lang: MentorionLang;
  onClose: () => void;
  onSave: (settings: DailyModeSettings) => Promise<string | null>;
}

export function DailyModeSettingsModal({ open, status, lang, onClose, onSave }: SettingsModalProps) {
  if (!open || !status) return null;
  const resetKey = `${status.settings.enabled}|${status.settings.start_date}|${status.settings.end_date ?? ""}|${status.settings.daily_target}`;
  return (
    <DailyModeSettingsForm
      key={resetKey}
      status={status}
      lang={lang}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function DailyModeSettingsForm({
  status,
  lang,
  onClose,
  onSave,
}: Omit<SettingsModalProps, "open"> & { status: DailyModeStatus }) {
  const t = COPY[lang];
  const { notifySuccess, notifyError } = useActionNotify();
  const [enabled, setEnabled] = useState(status.settings.enabled);
  const [startDate, setStartDate] = useState(status.settings.start_date);
  const [endDate, setEndDate] = useState(status.settings.end_date ?? "");
  const [target, setTarget] = useState(status.settings.daily_target);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const endBeforeStart = Boolean(endDate && startDate && endDate < startDate);
  const targetValid = Number.isInteger(target) && target >= 1 && target <= 200;
  const canSave = Boolean(startDate) && !endBeforeStart && targetValid && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const err = await onSave({
      enabled,
      start_date: startDate,
      end_date: endDate || null,
      daily_target: target,
    });
    setSaving(false);
    if (err !== null) {
      const msg = err || t.saveFailed;
      setError(msg);
      notifyError(msg);
    } else {
      notifySuccess(
        lang === "zh-Hant"
          ? enabled
            ? `已設為每日目標 ${target} pt`
            : "已關閉每日學習模式"
          : enabled
            ? `Set daily goal to ${target} pt`
            : "Daily Study Mode turned off",
      );
      onClose();
    }
  };

  const inputCls =
    "w-full px-3.5 py-2.5 border border-zinc-200 rounded-xl bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-[15px] disabled:opacity-50";

  return (
    <ModalShell
      open
      tier="base"
      ariaLabelledBy="daily-mode-title"
      dismissDisabled={saving}
      onClose={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-5 border-b border-zinc-200">
          <h2 id="daily-mode-title" className="text-lg font-semibold text-zinc-950 font-display">
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-950 hover:bg-zinc-100 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-[15px] font-medium text-zinc-950">{t.enable}</div>
              <div className="text-xs text-zinc-500 mt-0.5 leading-relaxed">{t.enableHint}</div>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="mt-1 w-5 h-5 accent-zinc-950 shrink-0"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="dm-start" className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                {t.startDate}
              </label>
              <CustomDatePicker
                id="dm-start"
                variant="compact"
                value={startDate}
                onChange={setStartDate}
                lang={lang}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="dm-end" className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                {t.endDate}
              </label>
              <CustomDatePicker
                id="dm-end"
                variant="compact"
                value={endDate}
                min={startDate || undefined}
                disabled={!endDate}
                placeholder={t.noEnd}
                onChange={setEndDate}
                lang={lang}
              />
              <label className="flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!endDate}
                  onChange={(e) => setEndDate(e.target.checked ? "" : startDate)}
                  className="w-3.5 h-3.5 accent-zinc-950"
                />
                {t.noEnd}
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="dm-target" className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
              {t.dailyTarget}
            </label>
            <input
              id="dm-target"
              type="number"
              min={1}
              max={200}
              value={Number.isNaN(target) ? "" : target}
              onChange={(e) => setTarget(e.target.valueAsNumber)}
              className={`${inputCls} sm:w-32`}
            />
          </div>

          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-zinc-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 text-sm font-medium text-zinc-600 hover:text-zinc-950 rounded-xl cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            className="px-5 py-2.5 bg-zinc-950 hover:bg-zinc-800 text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed flex items-center gap-2"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {t.save}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
