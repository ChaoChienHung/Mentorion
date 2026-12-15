import {
  AlertTriangle,
  BookOpen,
  Calendar as CalendarIcon,
  Database,
  Lock,
  Sparkles,
} from "lucide-react";
import { MENTORION_COPY, type MentorionLang } from "../i18n";
import type { DailyModeStatus, StatsResponse } from "../types";

export interface OverviewViewProps {
  notesCount: number;
  pendingTasksCount: number;
  stats: StatsResponse | null;
  dailyMode: DailyModeStatus | null;
  llmAvailable: boolean;
  lang: MentorionLang;
  onOpenDailyModeSettings: () => void;
  onNavigateTab: (tab: "reading" | "calendar" | "coach" | "schema") => void;
}

export function OverviewView({
  notesCount,
  pendingTasksCount,
  stats,
  dailyMode,
  llmAvailable,
  lang,
  onOpenDailyModeSettings,
  onNavigateTab,
}: OverviewViewProps) {
  const t = MENTORION_COPY[lang];

  return (
    <div className="max-w-5xl mx-auto space-y-20 pb-20 mentorion-view-enter" id="view-cover">
      {/* 00 · Full-Viewport Minimal Hero Cover */}
      <section className="min-h-[78vh] flex flex-col items-center justify-center text-center relative border-b border-zinc-200/70">
        <div className="text-[11px] font-mono uppercase tracking-[0.26em] text-zinc-400">
          {t.heroKicker}
        </div>
        <h2 className="text-6xl md:text-7xl font-bold font-display tracking-tight text-zinc-950 mt-5">
          Mentorion
        </h2>
        <p className="text-lg md:text-xl text-zinc-500 max-w-xl mt-5 leading-relaxed">
          {t.heroDesc}
        </p>
        <div className="mt-8 flex items-center gap-4 text-xs font-mono text-zinc-400">
          <span>{notesCount} {lang === "zh-Hant" ? "篇筆記" : "notes"}</span>
          <span>·</span>
          <span>{pendingTasksCount} {lang === "zh-Hant" ? "項待複習" : "pending"}</span>
        </div>
        <div className="absolute bottom-8 text-zinc-300 text-xs font-mono tracking-widest uppercase">
          ↓
        </div>
      </section>

      {/* 01 · STATISTICS */}
      <section className="space-y-6">
        <div className="text-xs font-mono uppercase tracking-[0.2em] text-zinc-400">
          01 · {lang === "zh-Hant" ? "數據統計" : "STATISTICS"}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="bg-white rounded-2xl p-6 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_6px_20px_-8px_rgba(15,23,42,0.08)] transition-all duration-200 space-y-1.5">
            <span className="text-xs text-zinc-500 font-medium block">
              {lang === "zh-Hant" ? "筆記庫收錄" : "Library Notes"}
            </span>
            <p className="text-4xl font-semibold font-mono text-zinc-950">
              {notesCount}
            </p>
            <span className="text-xs text-zinc-400 block">
              {lang === "zh-Hant" ? "可閱讀與出題的筆記" : "Indexed study notes"}
            </span>
          </div>

          <div className="bg-white rounded-2xl p-6 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_6px_20px_-8px_rgba(15,23,42,0.08)] transition-all duration-200 space-y-1.5">
            <span className="text-xs text-zinc-500 font-medium block">
              {t.metricNew}
            </span>
            <p className="text-4xl font-semibold font-mono text-zinc-950">
              {stats?.totalCompletedNew || 0}
            </p>
            <span className="text-xs text-zinc-400 block">{t.metricNewSub}</span>
          </div>

          <div className="bg-white rounded-2xl p-6 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_6px_20px_-8px_rgba(15,23,42,0.08)] transition-all duration-200 space-y-1.5">
            <span className="text-xs text-zinc-500 font-medium block">
              {t.metricRev}
            </span>
            <p className="text-4xl font-semibold font-mono text-zinc-950">
              {stats?.totalCompletedRevision || 0}
            </p>
            <span className="text-xs text-zinc-400 block">{t.metricRevSub}</span>
          </div>

          <div className="bg-white rounded-2xl p-6 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_6px_20px_-8px_rgba(15,23,42,0.08)] transition-all duration-200 space-y-1.5">
            <span className="text-xs text-zinc-500 font-medium block">
              {t.metricDeficit}
            </span>
            {dailyMode && dailyMode.phase !== "off" ? (
              <>
                <p className="text-4xl font-semibold font-mono text-zinc-950">
                  {dailyMode.debt}
                </p>
                <span className="text-xs text-zinc-400 block">{t.metricDeficitSub}</span>
              </>
            ) : (
              <button
                type="button"
                onClick={onOpenDailyModeSettings}
                className="block pt-2 text-sm font-semibold text-zinc-950 underline underline-offset-4 cursor-pointer text-left"
              >
                {t.dailyModeOffHint}
              </button>
            )}
          </div>
        </div>

        {stats && stats.overdueCount > 0 && (
          <div className="bg-zinc-100 border border-zinc-300 rounded-2xl px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-sm text-zinc-800">
              <AlertTriangle size={18} className="text-zinc-900 shrink-0" />
              <span>
                {lang === "zh-Hant"
                  ? `目前有 ${stats.overdueCount} 項逾期複習任務尚未完成。`
                  : `${stats.overdueCount} scheduled review tasks are overdue.`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab("calendar")}
              className="text-xs font-semibold text-zinc-950 underline underline-offset-4 cursor-pointer"
            >
              {lang === "zh-Hant" ? "前往複習月曆 →" : "Open Calendar →"}
            </button>
          </div>
        )}
      </section>

      {/* 02 · WORKSPACE OPTIONS */}
      <section className="space-y-6">
        <div className="text-xs font-mono uppercase tracking-[0.2em] text-zinc-400">
          02 · {lang === "zh-Hant" ? "工作區" : "WORKSPACE"}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <button
            type="button"
            onClick={() => onNavigateTab("reading")}
            className="text-left p-6 rounded-2xl bg-white border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-zinc-300 hover:shadow-[0_12px_28px_-12px_rgba(15,23,42,0.12)] hover:-translate-y-0.5 transition-all duration-200 ease-out cursor-pointer space-y-4 group"
          >
            <div className="w-10 h-10 rounded-xl bg-zinc-100 group-hover:bg-zinc-900 group-hover:text-white text-zinc-900 flex items-center justify-center transition-colors">
              <BookOpen size={19} strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <div className="text-base font-semibold text-zinc-950">{t.navReading}</div>
              <div className="text-xs text-zinc-500">
                {lang === "zh-Hant" ? "瀏覽筆記清單與主動回憶測驗" : "Browse notes & run active recall"}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab("calendar")}
            className="text-left p-6 rounded-2xl bg-white border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-zinc-300 hover:shadow-[0_12px_28px_-12px_rgba(15,23,42,0.12)] hover:-translate-y-0.5 transition-all duration-200 ease-out cursor-pointer space-y-4 group"
          >
            <div className="w-10 h-10 rounded-xl bg-zinc-100 group-hover:bg-zinc-900 group-hover:text-white text-zinc-900 flex items-center justify-center transition-colors">
              <CalendarIcon size={19} strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <div className="text-base font-semibold text-zinc-950">{t.navCalendar}</div>
              <div className="text-xs text-zinc-500">
                {lang === "zh-Hant" ? "檢視每日排程與 SM-2 複習節奏" : "Daily schedule & SM-2 cadence"}
              </div>
            </div>
          </button>

          <div className="relative group">
            <button
              type="button"
              disabled={!llmAvailable}
              onClick={() => {
                if (llmAvailable) onNavigateTab("coach");
              }}
              className={`w-full h-full text-left p-6 rounded-2xl border transition-all duration-200 ease-out space-y-4 ${
                !llmAvailable
                  ? "bg-zinc-50 border-zinc-200/75 opacity-65 cursor-not-allowed"
                  : "bg-white border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-zinc-300 hover:shadow-[0_12px_28px_-12px_rgba(15,23,42,0.12)] hover:-translate-y-0.5 cursor-pointer"
              }`}
            >
              <div className="flex items-center justify-between">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${
                    !llmAvailable
                      ? "bg-zinc-200/70 text-zinc-500"
                      : "bg-zinc-100 group-hover:bg-zinc-900 group-hover:text-white text-zinc-900"
                  }`}
                >
                  <Sparkles size={19} strokeWidth={1.75} />
                </div>
                {!llmAvailable && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-200/80 text-[11px] font-medium text-zinc-600">
                    <Lock size={11} />
                    <span>{lang === "zh-Hant" ? "已鎖定" : "Locked"}</span>
                  </span>
                )}
              </div>
              <div className="space-y-1">
                <div className="text-base font-semibold text-zinc-950">
                  {lang === "zh-Hant" ? "AI 導師" : "AI Mentor"}
                </div>
                <div className="text-xs text-zinc-500">
                  {lang === "zh-Hant"
                    ? "資源探索、跨來源出題、智慧重排與題庫治理"
                    : "Resource research, rescheduler, diagnosis & Bloom audit"}
                </div>
              </div>
            </button>
            {!llmAvailable && (
              <div
                role="tooltip"
                className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 w-max max-w-xs rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 shadow-xl text-left"
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                  <Lock size={12} className="shrink-0 text-zinc-400" />
                  <span>
                    {lang === "zh-Hant"
                      ? "未偵測到任何 LLM API Key"
                      : "No LLM API key detected"}
                  </span>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab("schema")}
            className="text-left p-6 rounded-2xl bg-white border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-zinc-300 hover:shadow-[0_12px_28px_-12px_rgba(15,23,42,0.12)] hover:-translate-y-0.5 transition-all duration-200 ease-out cursor-pointer space-y-4 group"
          >
            <div className="w-10 h-10 rounded-xl bg-zinc-100 group-hover:bg-zinc-900 group-hover:text-white text-zinc-900 flex items-center justify-center transition-colors">
              <Database size={19} strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <div className="text-base font-semibold text-zinc-950">{t.navSchema}</div>
              <div className="text-xs text-zinc-500">
                {lang === "zh-Hant" ? "從單檔或資料夾匯入與路徑檢查" : "Import files/folders & path checks"}
              </div>
            </div>
          </button>
        </div>
      </section>
    </div>
  );
}
