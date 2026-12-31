import { useState } from "react";
import { Copy, Loader2 } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import type { MentorionLang } from "../i18n";
import type { QuizQuestion } from "../types";
import { readApiError } from "../utils/apiError";
import { copyToClipboard } from "../utils/clipboard";
import { DIFFICULTY_STARS, QUESTION_TYPE_META, type DifficultyStar } from "../utils/questionMeta";
import { PhoneOptionRow } from "./PhoneOptionRow";

const COUNTS = [3, 5, 10, 15, 20, 30] as const;

/** What a chat does better than the bank comes first, so the preselected types are in view. */
const TYPES = [...QUESTION_TYPE_META].sort((a, b) => Number(isOpen(b.id)) - Number(isOpen(a.id)));
function isOpen(type: QuizQuestion["type"]) {
  return type === "short_answer" || type === "open";
}

const toggled = <T,>(list: readonly T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

/** Quiz on one note in an AI chat outside Mentorion: choose what it asks, then copy the prompt the backend writes. */
export function ExternalQuizSetup({ noteId, lang }: { noteId: number; lang: MentorionLang }) {
  const zh = lang === "zh-Hant";
  const { notifySuccess, notifyError, notifyInfo } = useActionNotify();
  const [types, setTypes] = useState<QuizQuestion["type"][]>(["short_answer", "open"]);
  const [levels, setLevels] = useState<DifficultyStar[]>([...DIFFICULTY_STARS]);
  const [count, setCount] = useState<number>(5);
  const [busy, setBusy] = useState(false);
  /** Kept when the browser refuses to copy after the wait for the backend; the next tap copies at once. */
  const [ready, setReady] = useState<{ request: string; prompt: string } | null>(null);

  const request = JSON.stringify({
    note_id: noteId,
    count,
    question_types: types,
    difficulties: levels.length === DIFFICULTY_STARS.length ? [] : levels,
    language: lang,
  });

  const copy = async () => {
    setBusy(true);
    try {
      let prompt = ready?.request === request ? ready.prompt : null;
      if (prompt === null) {
        const res = await fetch("/api/quiz/chat-prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: request,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(readApiError(data, `HTTP ${res.status}`).message);
        prompt = (data as { prompt: string }).prompt;
      }
      if (await copyToClipboard(prompt)) {
        setReady(null);
        notifySuccess(zh ? "已複製，貼到 ChatGPT 等 AI 就會開始考你" : "Copied. Paste it into an AI chat to start");
      } else {
        setReady({ request, prompt });
        notifyInfo(zh ? "提示詞準備好了，請再按一次複製" : "The prompt is ready. Tap copy once more");
      }
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="text-left md:rounded-2xl md:border md:border-zinc-200 md:bg-white md:p-5">
      <div className="divide-y divide-zinc-200">
        <PhoneOptionRow
          multiple
          label={zh ? "題型" : "Types"}
          options={TYPES.map((t) => ({
            key: t.id,
            label: zh ? t.zh : t.en,
            selected: types.includes(t.id),
            onSelect: () => setTypes(toggled(types, t.id)),
          }))}
        />
        <PhoneOptionRow
          multiple
          label={zh ? "難度" : "Level"}
          options={DIFFICULTY_STARS.map((star) => ({
            key: String(star),
            label: `${star} ★`,
            selected: levels.includes(star),
            onSelect: () => setLevels(toggled(levels, star).sort()),
          }))}
        />
        <PhoneOptionRow
          label={zh ? "題數" : "Count"}
          options={COUNTS.map((n) => ({ key: String(n), label: String(n), selected: count === n, onSelect: () => setCount(n) }))}
        />
      </div>
      <p className="border-t border-zinc-200 pt-4 text-sm leading-relaxed text-zinc-600">
        {zh
          ? "會複製整篇筆記和出題指令。貼到 ChatGPT 等 AI，它會一題一題考你，結果不會記回 Mentorion。"
          : "Copies the note with instructions. Paste it into an AI chat and it quizzes you one question at a time. Results are not recorded in Mentorion."}
      </p>
      <div className="quiz-setup-actions mt-4 flex justify-end">
        <button
          type="button"
          disabled={busy || types.length === 0 || levels.length === 0}
          onClick={() => void copy()}
          className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-zinc-950 px-5 py-2.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Copy size={15} />}
          {zh ? `複製提示詞（${count} 題）` : `Copy prompt (${count})`}
        </button>
      </div>
    </div>
  );
}
