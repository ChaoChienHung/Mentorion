import type { ReactNode } from "react";
import { BarChart3, CalendarCheck, ChevronRight, Database, Info, PlusCircle, Settings, Sparkles } from "lucide-react";
import { useBackLayer } from "../hooks/useBackLayer";
import { MENTORION_COPY, type MentorionLang } from "../i18n";

export type MoreTab = "add_task" | "stats" | "schema" | "coach";

interface PhoneMorePageProps {
  lang: MentorionLang;
  llmAvailable: boolean;
  dailyModeOn: boolean;
  onClose: () => void;
  onNavigateTab: (tab: MoreTab) => void;
  onOpenDailyMode: () => void;
  onOpenHelp: () => void;
  onOpenSettings: () => void;
}

/** What the bottom tabs do not hold: study tools as cards, the rest as one short list. */
export function PhoneMorePage(props: PhoneMorePageProps) {
  const { lang, llmAvailable, dailyModeOn, onClose, onNavigateTab } = props;
  const zh = lang === "zh-Hant";
  const t = MENTORION_COPY[lang];
  useBackLayer(true, onClose);

  const go = (action: () => void) => () => {
    onClose();
    action();
  };
  const card = (icon: ReactNode, label: string, detail: string, action: () => void, disabled = false) => (
    <button
      key={label}
      type="button"
      disabled={disabled}
      onClick={go(action)}
      className="flex min-h-32 flex-col justify-between rounded-2xl bg-white p-4 text-left active:bg-zinc-50"
    >
      <span
        className={`flex size-10 items-center justify-center rounded-xl ${disabled ? "bg-zinc-100 text-zinc-400" : "bg-zinc-950 text-white"}`}
      >
        {icon}
      </span>
      <span>
        <span className={`block text-[15px] font-semibold ${disabled ? "text-zinc-500" : "text-zinc-950"}`}>{label}</span>
        <span className="mt-0.5 block text-xs text-zinc-500">{detail}</span>
      </span>
    </button>
  );
  const row = (icon: ReactNode, label: string, action: () => void) => (
    <li key={label}>
      <button type="button" onClick={go(action)} className="flex min-h-14 w-full items-center gap-3.5 px-4 text-left text-[15px] text-zinc-950">
        <span className="shrink-0 text-zinc-600">{icon}</span>
        <span className="min-w-0 flex-1">{label}</span>
        <ChevronRight size={16} className="shrink-0 text-zinc-400" />
      </button>
    </li>
  );

  return (
    <div
      id="phone-more"
      className="fixed inset-x-0 top-0 bottom-[var(--mobile-nav-h)] z-50 space-y-4 overflow-y-auto overscroll-contain bg-zinc-100 px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))] text-left md:hidden"
    >
      <h1 className="text-2xl font-bold font-display text-zinc-950">{zh ? "更多" : "More"}</h1>
      <div className="grid grid-cols-2 gap-3">
        {card(<PlusCircle size={20} />, t.navNewTask, zh ? "把筆記排進複習" : "Schedule a note", () => onNavigateTab("add_task"))}
        {card(<BarChart3 size={20} />, t.navStats, zh ? "學習量與答題表現" : "Load and results", () => onNavigateTab("stats"))}
        {card(
          <CalendarCheck size={20} />,
          zh ? "每日學習模式" : "Daily mode",
          dailyModeOn ? (zh ? "已開啟" : "On") : zh ? "未開啟" : "Off",
          props.onOpenDailyMode,
        )}
        {card(
          <Sparkles size={20} />,
          zh ? "AI 導師" : "AI Mentor",
          llmAvailable ? (zh ? "弱點分析與重排進度" : "Weak spots and rescheduling") : zh ? "要先在設定加入 API Key" : "Add an API key in Settings",
          () => onNavigateTab("coach"),
          !llmAvailable,
        )}
      </div>
      <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl bg-white">
        {row(<Database size={19} />, t.navSchema, () => onNavigateTab("schema"))}
        {row(<Settings size={19} />, t.settings, props.onOpenSettings)}
        {row(<Info size={19} />, zh ? "使用手冊與 AI 協助" : "User guide and AI help", props.onOpenHelp)}
      </ul>
    </div>
  );
}
