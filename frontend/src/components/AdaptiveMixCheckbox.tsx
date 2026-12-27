import { Check } from "lucide-react";
import type { MentorionLang } from "../i18n";

interface AdaptiveMixCheckboxProps {
  lang: MentorionLang;
  checked: boolean;
  disabled?: boolean;
  /** What the mix does right now, e.g. the counts per type. */
  detail?: string | null;
  note?: string | null;
  onToggle: () => void;
}

/** 「適性配題」勾選框，出題（AiQuestionPanel）與抽題（QuizSetupPanel）共用。 */
export function AdaptiveMixCheckbox({ lang, checked, disabled, detail, note, onToggle }: AdaptiveMixCheckboxProps) {
  const zh = lang === "zh-Hant";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={onToggle}
      className="w-full flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-white hover:border-zinc-300 px-3.5 py-2.5 text-left transition-all cursor-pointer disabled:cursor-wait"
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
          checked ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white text-transparent"
        }`}
      >
        <Check size={11} strokeWidth={3} />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-xs font-medium text-zinc-900">{zh ? "適性配題" : "Adaptive mix"}</span>
        <span className="block text-[11px] text-zinc-500">
          {(checked && detail) ||
            (zh
              ? "依這篇筆記的熟練度分配題型：不熟時多選擇題，越熟越多要自己寫出答案的題目"
              : "Question types follow this note's mastery: more choice questions early on, more written answers as you improve")}
        </span>
        {checked && note && <span className="block text-[11px] text-zinc-500">{note}</span>}
      </span>
    </button>
  );
}
