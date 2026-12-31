import { useState } from "react";
import { CloudOff, Loader2, RefreshCw, Smartphone, TriangleAlert, X } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { offline } from "../offline/mentorion";
import { offlineSupported } from "../offline/store";
import { SyncProgressLine } from "./SyncProgressLine";
import { useOffline } from "../offline/useOffline";

const DISMISSED_KEY = "mentorion.offline.installHintDismissed";
const installed = () => window.matchMedia("(display-mode: standalone)").matches;

/** One line above the content, part of its flow, so it never covers a button or the bottom bar. */
export function OfflineStatusBar({ lang, onOpenSettings }: { lang: MentorionLang; onOpenSettings: () => void }) {
  const zh = lang === "zh-Hant";
  const { enabled, problem, pending, syncing, progress } = useOffline();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY) === "1");
  const row = "flex items-center gap-2.5 px-4 py-2 text-[13px] leading-snug border-b";
  const action =
    "shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white text-zinc-900 text-xs font-medium hover:border-zinc-900 transition-colors cursor-pointer disabled:opacity-50";

  if (!enabled) {
    if (dismissed || !installed() || !offlineSupported()) return null;
    return (
      <div id="offline-status" role="status" className={`${row} bg-white border-zinc-200 text-zinc-700`}>
        <Smartphone size={15} className="shrink-0" />
        <span className="flex-1 min-w-0">
          {zh ? "已安裝，但電腦關著時還不能用" : "Installed, but it still needs the computer to be on"}
        </span>
        <button type="button" onClick={onOpenSettings} className={action}>
          {zh ? "打開離線使用" : "Turn on offline use"}
        </button>
        <button
          type="button"
          aria-label={zh ? "不再顯示" : "Dismiss"}
          onClick={() => {
            localStorage.setItem(DISMISSED_KEY, "1");
            setDismissed(true);
          }}
          className="shrink-0 p-1.5 text-zinc-400 hover:text-zinc-900 cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>
    );
  }

  if (progress?.slow) {
    return (
      <div id="offline-status" className={`${row} bg-zinc-100 border-zinc-200 text-zinc-700`}>
        <SyncProgressLine progress={progress} lang={lang} />
      </div>
    );
  }
  if (!problem) return null;
  if (problem === "unreachable") {
    return (
      <div id="offline-status" role="status" className={`${row} bg-zinc-100 border-zinc-200 text-zinc-700`}>
        <CloudOff size={15} className="shrink-0" />
        <span className="flex-1 min-w-0">
          {zh ? "離線中" : "Offline"}
          {pending > 0 && (zh ? ` · ${pending} 筆待同步` : ` · ${pending} to sync`)}
        </span>
        <button type="button" disabled={syncing} onClick={() => void offline.sync()} className={action}>
          {syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {syncing ? (zh ? "同步中" : "Syncing") : zh ? "立即同步" : "Sync now"}
        </button>
      </div>
    );
  }
  return (
    <div id="offline-status" role="alert" className={`${row} bg-amber-50 border-amber-200 text-amber-950`}>
      <TriangleAlert size={15} className="shrink-0" />
      <span className="flex-1 min-w-0">
        {problem === "version"
          ? zh
            ? "手機和電腦的版本不同，更新後才能同步"
            : "This device and the computer run different versions"
          : zh
            ? `同步失敗，${pending} 筆紀錄還留在這台裝置`
            : `Sync failed; ${pending} records are kept on this device`}
      </span>
      <button type="button" onClick={onOpenSettings} className={action}>
        {zh ? "處理" : "Fix"}
      </button>
    </div>
  );
}
