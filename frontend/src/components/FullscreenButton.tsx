import { Maximize2, Minimize2 } from "lucide-react";
import type { MentorionLang } from "../i18n";

export function FullscreenButton({
  fullscreen,
  onChange,
  lang,
}: {
  fullscreen: boolean;
  onChange: (next: boolean) => void;
  lang: MentorionLang;
}) {
  const zh = lang === "zh-Hant";
  const label = fullscreen ? (zh ? "離開全螢幕" : "Exit full screen") : zh ? "全螢幕" : "Full screen";
  return (
    <button
      type="button"
      onClick={() => onChange(!fullscreen)}
      aria-label={label}
      title={label}
      className="max-md:hidden p-2 rounded-lg text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 cursor-pointer"
    >
      {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
    </button>
  );
}
