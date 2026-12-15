import { ClipboardCopy } from "lucide-react";

interface PromptPreviewBoxProps {
  title: string;
  prompt: string;
  copyLabel: string;
  onCopy: () => void;
  maxHeightClass?: string;
}

/** Shared collapsible Prompt Bridge preview block with copy button and selectable monospace text. */
export function PromptPreviewBox({
  title,
  prompt,
  copyLabel,
  onCopy,
  maxHeightClass = "max-h-56",
}: PromptPreviewBoxProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
        <span>{title}</span>
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-950 cursor-pointer"
        >
          <ClipboardCopy size={11} />
          <span>{copyLabel}</span>
        </button>
      </div>
      <pre
        className={`${maxHeightClass} overflow-y-auto whitespace-pre-wrap rounded-xl border border-zinc-200 bg-white p-3 text-[11px] leading-relaxed text-zinc-700 select-text`}
      >
        {prompt}
      </pre>
    </div>
  );
}
