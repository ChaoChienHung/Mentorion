import { Check, Loader2 } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { SyncProgress } from "../offline/store";

const STAGES = ["send", "download", "save", "done"] as const;

function stageLabel({ stage, sending }: SyncProgress, zh: boolean) {
  if (stage === "send") {
    if (!sending) return zh ? "檢查更新" : "Checking for updates";
    return zh ? `送出 ${sending} 筆紀錄` : `Sending ${sending} ${sending === 1 ? "record" : "records"}`;
  }
  if (stage === "download") return zh ? "下載更新" : "Downloading updates";
  if (stage === "save") return zh ? "存到裝置" : "Saving to this device";
  return zh ? "同步完成" : "Synced";
}

/** The stage a sync has really reached; no percentage, because the total time is not known. */
export function SyncProgressLine({ progress, lang }: { progress: SyncProgress; lang: MentorionLang }) {
  const zh = lang === "zh-Hant";
  const { stage, pictures } = progress;
  const reached = STAGES.indexOf(stage);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
      {stage === "done" ? <Check size={15} className="shrink-0" /> : <Loader2 size={15} className="shrink-0 animate-spin" />}
      <span className="min-w-0 flex-1 truncate">
        <span role="status">{stageLabel(progress, zh)}</span>
        {stage === "save" && pictures && (
          <span aria-hidden="true" className="tabular-nums text-zinc-500">
            {zh ? ` · 圖片 ${pictures.saved} / ${pictures.total}` : ` · pictures ${pictures.saved} / ${pictures.total}`}
          </span>
        )}
      </span>
      <span aria-hidden="true" className="flex shrink-0 gap-1">
        {STAGES.slice(0, 3).map((s, i) => (
          <span key={s} className={`h-1 w-5 rounded-full ${i <= reached ? "bg-zinc-900" : "bg-zinc-300"}`} />
        ))}
      </span>
    </div>
  );
}
