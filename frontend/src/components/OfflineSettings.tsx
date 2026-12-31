import { useState } from "react";
import { Download, Loader2, RefreshCw, Smartphone } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { offline } from "../offline/mentorion";
import { offlineSupported } from "../offline/store";
import { useOffline } from "../offline/useOffline";
import { SyncProgressLine } from "./SyncProgressLine";
import { ConfirmDialog } from "./FeedbackOverlay";

/** Settings section: offline use is turned on per device (docs/specs/phone-access-spec.md). */
export function OfflineSettings({ lang }: { lang: MentorionLang }) {
  const zh = lang === "zh-Hant";
  const status = useOffline();
  const { enabled, pending, problem, syncing, syncedAt, progress } = status;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const supported = offlineSupported();
  const button =
    "inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-300 bg-white hover:border-zinc-900 text-zinc-900 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

  // Unsynced work may only be dropped after the computer refused it and it was saved as a file.
  const canRemove = pending === 0 || (problem === "rejected" && downloaded);

  const run = async (action: () => Promise<string | null | void>) => {
    setBusy(true);
    setError(null);
    try {
      const failure = await action();
      setError(failure ? failure : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const enable = async () => {
    const failed = await offline.enable();
    if (!failed) return null;
    if (failed.problem === "unreachable") {
      return zh ? "連不到電腦，第一次要連著電腦下載資料。" : "Computer unreachable. The first download needs it.";
    }
    if (failed.problem === "version") {
      return zh ? "電腦上的後端版本不同，請重新啟動後再試。" : "The backend is a different version. Restart it and retry.";
    }
    return (zh ? "沒有打開成功：" : "Could not turn it on: ") + (failed.message ?? "");
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(offline.pendingFile(), null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `mentorion-unsynced-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  };

  return (
    <div id="offline-settings" className="space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Smartphone size={16} className="text-zinc-900" />
            <div className="text-[15px] font-medium text-zinc-950">{zh ? "離線使用" : "Offline use"}</div>
          </div>
          <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
            {zh
              ? "把筆記和題目存在這台裝置，電腦關著時也能複習，連上後自動同步。只安裝 App 不會打開這個功能。"
              : "Keeps notes and questions on this device so you can review while the computer is off; syncs when it is back. Installing the app does not turn this on."}
          </p>
        </div>
        {!enabled && supported && (
          <button type="button" disabled={busy} onClick={() => void run(enable)} className={`${button} shrink-0`}>
            {busy && <Loader2 size={13} className="animate-spin" />}
            {busy ? (zh ? "準備中" : "Preparing") : zh ? "打開" : "Turn on"}
          </button>
        )}
      </div>

      {!supported && !enabled && (
        <p className="text-xs text-zinc-500">
          {zh
            ? "這個網址不能用：需要 HTTPS（Tailscale 網址）和 npm run phone 打包的版本。"
            : "Not available at this address: it needs HTTPS (the Tailscale address) and the build from npm run phone."}
        </p>
      )}

      {/* The first download is worth watching from the start; later ones only when they take a while. */}
      {progress && (progress.slow || !enabled) && (
        <div className="flex rounded-xl bg-zinc-100 px-3 py-2.5 text-[13px] text-zinc-700">
          <SyncProgressLine progress={progress} lang={lang} />
        </div>
      )}

      {enabled && (
        <>
          <div className="text-xs text-zinc-700 space-y-1" role="status">
            <div>
              {pending > 0
                ? zh
                  ? `${pending} 筆紀錄還沒同步`
                  : `${pending} records not synced yet`
                : zh
                  ? "全部已同步"
                  : "Everything is synced"}
              {syncedAt &&
                (zh ? ` · 上次同步 ${new Date(syncedAt).toLocaleString("zh-TW")}` : ` · Last sync ${new Date(syncedAt).toLocaleString("en")}`)}
            </div>
            {problem === "unreachable" && <div>{zh ? "目前連不到電腦" : "Computer unreachable right now"}</div>}
            {problem === "version" && (
              <div className="text-amber-800">
                {zh
                  ? "手機和電腦的版本不同。先更新；還是不行就重新啟動電腦上的後端。"
                  : "Versions differ. Update first; if that does not help, restart the backend."}
              </div>
            )}
            {problem === "rejected" && (
              <div className="text-amber-800 break-words">
                {zh ? "電腦沒有接受：" : "The computer refused: "}
                {status.message}
              </div>
            )}
            {status.persisted === false && (
              <div className="text-zinc-500">
                {zh
                  ? "瀏覽器沒有保證永久保存，空間不足時可能清掉，記得常同步。"
                  : "The browser may clear this data when space runs low, so sync often."}
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={syncing || busy} onClick={() => void offline.sync()} className={button}>
              {syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              {syncing ? (zh ? "同步中" : "Syncing") : zh ? "立即同步" : "Sync now"}
            </button>
            <button type="button" disabled={busy} onClick={() => void run(() => offline.update())} className={button}>
              {zh ? "更新並重新載入" : "Update and reload"}
            </button>
            {pending > 0 && problem === "rejected" && (
              <button type="button" onClick={download} className={button}>
                <Download size={13} />
                {zh ? "下載未同步的紀錄" : "Download unsynced records"}
              </button>
            )}
            <button type="button" disabled={busy || syncing || !canRemove} onClick={() => setConfirming(true)} className={button}>
              {zh ? "移除離線資料" : "Remove offline data"}
            </button>
          </div>
          {!canRemove && (
            <p className="text-xs text-zinc-500">
              {problem === "rejected"
                ? zh
                  ? "先下載未同步的紀錄，才能移除。"
                  : "Download the unsynced records before removing."
                : zh
                  ? "同步完才能移除，避免紀錄遺失。"
                  : "Sync first, so no work is lost."}
            </p>
          )}
        </>
      )}

      {error && (
        <p role="alert" className="text-xs text-rose-700 break-words">
          {error}
        </p>
      )}

      <ConfirmDialog
        open={confirming}
        title={zh ? "移除這台裝置的離線資料？" : "Remove offline data from this device?"}
        message={
          zh
            ? "電腦上的資料不受影響。之後電腦關著時，這台裝置就不能用。"
            : "Nothing on the computer changes. This device will need the computer to be on again."
        }
        confirmLabel={zh ? "移除" : "Remove"}
        cancelLabel={zh ? "取消" : "Cancel"}
        destructive
        busy={busy}
        onConfirm={() =>
          run(async () => {
            // Something may have been recorded while the dialog was open.
            const now = offline.getStatus();
            if (now.pending > 0 && !(now.problem === "rejected" && downloaded)) {
              setConfirming(false);
              return zh ? "剛才有新的紀錄，先同步再移除。" : "New work was recorded. Sync first.";
            }
            await offline.disable();
            // Start again from the computer's data.
            location.reload();
          })
        }
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
