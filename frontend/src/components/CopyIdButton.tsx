import { Copy } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import type { MentorionLang } from "../i18n";
import { copyToClipboard } from "../utils/clipboard";

/** A saved question's ID: may be truncated on screen, copies in full. Paste it into the question bank search to find it again. */
export function CopyIdButton({ id, lang }: { id: string | null | undefined; lang: MentorionLang }) {
  const { notifySuccess, notifyError } = useActionNotify();
  const zh = lang === "zh-Hant";
  if (!id) return null;
  const label = zh ? `複製 ID：${id}` : `Copy ID: ${id}`;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={async () => {
        if (await copyToClipboard(id)) notifySuccess(zh ? "已複製 ID" : "ID copied");
        else notifyError(zh ? "無法使用剪貼簿，沒有複製" : "Can't access the clipboard; nothing was copied");
      }}
      className="inline-flex items-center gap-1 min-w-0 max-w-[11rem] px-1.5 py-1 rounded text-[10.5px] font-mono text-zinc-400 hover:text-zinc-950 hover:bg-zinc-100 cursor-pointer transition-colors"
    >
      <span className="truncate">{id}</span>
      <Copy size={11} className="shrink-0" />
    </button>
  );
}
