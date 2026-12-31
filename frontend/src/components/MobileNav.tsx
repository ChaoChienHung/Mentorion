import type { ReactNode } from "react";
import { BookOpen, Calendar, CalendarCheck, Menu, Shuffle } from "lucide-react";
import { MENTORION_COPY, type MentorionLang } from "../i18n";

const PRIMARY_TABS = ["cover", "reading", "calendar", "interleaved"] as const;
export type MobilePrimaryTab = (typeof PRIMARY_TABS)[number];

interface MobileNavProps {
  activeTab: string;
  menuOpen: boolean;
  /** Reviews due today or earlier */
  dueCount: number;
  lang: MentorionLang;
  onSelectTab: (tab: MobilePrimaryTab) => void;
  onToggleMenu: () => void;
}

/** Bottom tab bar below `md`; "More" opens the full sidebar, which holds every other view. */
export function MobileNav({ activeTab, menuOpen, dueCount, lang, onSelectTab, onToggleMenu }: MobileNavProps) {
  const t = MENTORION_COPY[lang];
  const tabs: Record<MobilePrimaryTab, { icon: ReactNode; label: string }> = {
    cover: { icon: <CalendarCheck size={20} strokeWidth={1.75} />, label: lang === "zh-Hant" ? "今天" : "Today" },
    reading: { icon: <BookOpen size={20} strokeWidth={1.75} />, label: t.navReading },
    calendar: { icon: <Calendar size={20} strokeWidth={1.75} />, label: t.navCalendar },
    interleaved: { icon: <Shuffle size={20} strokeWidth={1.75} />, label: t.navInterleaved },
  };
  const moreActive = menuOpen || !PRIMARY_TABS.some((tab) => tab === activeTab);
  const itemClass = (active: boolean) =>
    `relative flex flex-col items-center justify-center gap-1 h-14 min-w-0 text-[11px] font-medium cursor-pointer transition-colors ${
      active ? "text-white" : "text-zinc-500"
    }`;

  return (
    <nav
      id="mobile-nav"
      aria-label={lang === "zh-Hant" ? "主要導覽" : "Main navigation"}
      className="md:hidden fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 bg-[#141518] border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
    >
      {PRIMARY_TABS.map((tab) => {
        const active = !menuOpen && activeTab === tab;
        return (
          <button
            key={tab}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => onSelectTab(tab)}
            className={itemClass(active)}
          >
            {tabs[tab].icon}
            <span className="max-w-full truncate px-0.5">{tabs[tab].label}</span>
            {tab === "cover" && dueCount > 0 && (
              <span className="absolute top-1 left-1/2 ml-2 min-w-4 px-1 rounded-full bg-zinc-700 text-white text-[10px] leading-4 font-mono text-center">
                {dueCount > 99 ? "99+" : dueCount}
              </span>
            )}
          </button>
        );
      })}
      <button
        type="button"
        aria-expanded={menuOpen}
        aria-controls="app-sidebar"
        onClick={onToggleMenu}
        className={itemClass(moreActive)}
      >
        <Menu size={20} strokeWidth={1.75} />
        <span>{lang === "zh-Hant" ? "更多" : "More"}</span>
      </button>
    </nav>
  );
}
