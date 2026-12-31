import type { ReactNode } from "react";
import { BarChart3, CalendarCheck, ChevronRight, Database, Info, NotebookPen, PlusCircle, Settings, Sparkles } from "lucide-react";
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
  onOpenQuickNotes: () => void;
  onOpenHelp: () => void;
  onOpenSettings: () => void;
}

/** What the bottom tabs do not hold. Nothing here repeats a tab. */
export function PhoneMorePage(props: PhoneMorePageProps) {
  const { lang, llmAvailable, dailyModeOn, onClose, onNavigateTab } = props;
  const zh = lang === "zh-Hant";
  const t = MENTORION_COPY[lang];
  useBackLayer(true, onClose);

  const go = (action: () => void) => () => {
    onClose();
    action();
  };
  const row = (icon: ReactNode, label: string, action: () => void, detail?: string, disabled = false) => (
    <li key={label}>
      <button
        type="button"
        disabled={disabled}
        onClick={go(action)}
        className="flex min-h-13 w-full items-center gap-3.5 text-left text-base text-zinc-950 disabled:text-zinc-400"
      >
        <span className="shrink-0 text-zinc-500">{icon}</span>
        <span className="min-w-0 flex-1">{label}</span>
        {detail && <span className="shrink-0 text-xs text-zinc-500">{detail}</span>}
        {!disabled && <ChevronRight size={16} className="shrink-0 text-zinc-400" />}
      </button>
    </li>
  );
  const group = (title: string, rows: ReactNode) => (
    <section>
      <h2 className="mb-1 text-xs font-medium text-zinc-500">{title}</h2>
      <ul className="divide-y divide-zinc-200 border-y border-zinc-200">{rows}</ul>
    </section>
  );

  return (
    <div
      id="phone-more"
      className="fixed inset-x-0 top-0 bottom-[var(--mobile-nav-h)] z-50 space-y-7 overflow-y-auto overscroll-contain bg-white px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))] text-left md:hidden"
    >
      <h1 className="text-2xl font-bold font-display text-zinc-950">{zh ? "更多" : "More"}</h1>
      {group(
        zh ? "學習" : "Study",
        <>
          {row(<PlusCircle size={19} />, t.navNewTask, () => onNavigateTab("add_task"))}
          {row(
            <CalendarCheck size={19} />,
            zh ? "每日學習模式" : "Daily mode",
            props.onOpenDailyMode,
            dailyModeOn ? (zh ? "已開啟" : "On") : zh ? "未開啟" : "Off",
          )}
          {row(<NotebookPen size={19} />, t.navQuickNotes, props.onOpenQuickNotes)}
          {row(
            <Sparkles size={19} />,
            zh ? "AI 導師" : "AI Mentor",
            () => onNavigateTab("coach"),
            llmAvailable ? undefined : zh ? "需要 API Key" : "Needs an API key",
            !llmAvailable,
          )}
        </>,
      )}
      {group(zh ? "紀錄" : "Records", row(<BarChart3 size={19} />, t.navStats, () => onNavigateTab("stats")))}
      {group(
        zh ? "系統" : "System",
        <>
          {row(<Database size={19} />, t.navSchema, () => onNavigateTab("schema"))}
          {row(<Settings size={19} />, t.settings, props.onOpenSettings)}
          {row(<Info size={19} />, zh ? "使用手冊與 AI 協助" : "User guide and AI help", props.onOpenHelp)}
        </>,
      )}
    </div>
  );
}
