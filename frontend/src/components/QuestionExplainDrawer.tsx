import { useMemo, useState } from "react";
import { Check, Loader2, Lock, Sparkles, Wand2 } from "lucide-react";
import { useToast } from "../context/toastContext";
import type { MentorionLang } from "../i18n";
import type { Note, QuizQuestion } from "../types";
import { readApiError } from "../utils/apiError";
import { copyToClipboard } from "../utils/clipboard";
import { renderMentorionMarkdown } from "../utils/markdown";
import { PromptPreviewBox } from "./PromptPreviewBox";

interface QuestionExplainDrawerProps {
  open: boolean;
  onClose: () => void;
  note: Note;
  question: QuizQuestion;
  lang: MentorionLang;
  llmAvailable: boolean;
  userAnswer: string;
  isCorrect: boolean | null;
}

function formatCorrectAnswer(q: QuizQuestion, zh: boolean): string {
  if (q.type === "true_false" && typeof q.answer === "boolean") {
    return q.answer ? (zh ? "正確 (True)" : "True") : zh ? "錯誤 (False)" : "False";
  }
  if (q.type === "multi_select" && q.answers && q.answers.length > 0) {
    return q.answers.join(" / ");
  }
  if (q.type === "fill_in_blank" && q.blanks && q.blanks.length > 0) {
    return q.blanks.join(" / ");
  }
  if (q.answer !== undefined && q.answer !== null && String(q.answer).trim()) {
    return String(q.answer);
  }
  if (q.reference_points && q.reference_points.length > 0) {
    return q.reference_points.join("; ");
  }
  return "";
}

/**
 * 每題作答揭曉後的「AI 深度解析」雙軌抽屜：
 * 1. 用 LLM API 直接解釋（POST /api/quiz/explain；無 API Key 時鎖住）。
 * 2. 產生並複製解題 Prompt（POST /api/quiz/explain-prompt），貼到任何瀏覽器 LLM 即可追問。
 */
export function QuestionExplainDrawer({
  open,
  onClose,
  note,
  question,
  lang,
  llmAvailable,
  userAnswer,
  isCorrect,
}: QuestionExplainDrawerProps) {
  const zh = lang === "zh-Hant";
  const { showToast } = useToast();
  const [followup, setFollowup] = useState("");
  const [busy, setBusy] = useState<"" | "api" | "prompt">("");
  const [explanation, setExplanation] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const renderedHtml = useMemo(
    () => (explanation ? renderMentorionMarkdown(explanation) : ""),
    [explanation],
  );

  const buildPayload = () => {
    const ownerNoteId =
      question.owner_note_id ?? (note.id > 0 ? note.id : null);
    const ownerTitle =
      question.owner_note_title ||
      question.former_note_title ||
      question.category ||
      (note.id > 0 ? note.title : zh ? "獨立題目" : "Standalone Question");
    // In interleaved mode, only pass note.content inline when it belongs to this question's note;
    // otherwise let backend load the owner note's content via `note_id`.
    const ownerContent =
      ownerNoteId !== null && ownerNoteId === note.id ? note.content : "";
    return {
      note_id: ownerNoteId,
      title: ownerTitle,
      content: ownerContent,
      question_type: question.type,
      prompt: question.prompt,
      options: question.options ?? [],
      correct_answer: formatCorrectAnswer(question, zh),
      user_answer: userAnswer,
      is_correct: isCorrect,
      existing_explanation: question.explanation ?? "",
      followup_question: followup.trim(),
      language: lang,
    };
  };

  const explainWithApi = async () => {
    setError(null);
    setBusy("api");
    try {
      const res = await fetch("/api/quiz/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          readApiError(data, zh ? "AI 解析生成失敗" : "Failed to explain question").message,
        );
      }
      setExplanation(String(data.explanation || ""));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const copyPromptText = async (text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      showToast(
        zh
          ? "已複製解題 Prompt，可貼到任何 LLM"
          : "Explanation prompt copied. Paste it into any LLM.",
      );
    } else {
      setShowPrompt(true);
      showToast(
        zh
          ? "無法存取剪貼簿，請從下方預覽手動複製"
          : "Clipboard unavailable; copy manually from the preview below.",
        "error",
      );
    }
  };

  const buildAndCopyPrompt = async () => {
    setError(null);
    setCopied(false);
    setBusy("prompt");
    try {
      const res = await fetch("/api/quiz/explain-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          readApiError(data, zh ? "產生解題 Prompt 失敗" : "Failed to build explain prompt").message,
        );
      }
      const nextPrompt = String(data.prompt || "");
      setPrompt(nextPrompt);
      await copyPromptText(nextPrompt);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  if (!open) {
    return null;
  }

  return (
    <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/80 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
          <Sparkles size={12} />
          <span>{zh ? "AI 深度解析" : "AI Deep Explanation"}</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] text-zinc-400 hover:text-zinc-700 cursor-pointer"
        >
          {zh ? "收合" : "Hide"}
        </button>
      </div>

      <input
        type="text"
        value={followup}
        onChange={(e) => setFollowup(e.target.value)}
        placeholder={
          zh
            ? "想特別追問什麼？（選填，例如：為什麼選項 B 不對？）"
            : "Optional follow-up (e.g. why is option B wrong?)"
        }
        className="w-full px-3 py-2 rounded-xl border border-zinc-200/90 bg-white focus:border-zinc-400 focus:outline-none text-xs text-zinc-800 placeholder:text-zinc-400"
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!llmAvailable || busy !== ""}
          onClick={() => void explainWithApi()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
        >
          {busy === "api" ? (
            <Loader2 size={12} className="animate-spin" />
          ) : llmAvailable ? (
            <Sparkles size={12} />
          ) : (
            <Lock size={11} />
          )}
          <span>{zh ? "用 LLM API 解釋" : "Explain with LLM API"}</span>
        </button>

        <button
          type="button"
          disabled={busy !== ""}
          onClick={() => void buildAndCopyPrompt()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-40 text-zinc-800 text-xs font-medium cursor-pointer transition-colors"
        >
          {busy === "prompt" ? (
            <Loader2 size={12} className="animate-spin" />
          ) : copied ? (
            <Check size={12} />
          ) : (
            <Wand2 size={12} />
          )}
          <span>
            {copied
              ? zh
                ? "已複製解題 Prompt"
                : "Prompt Copied"
              : zh
                ? "複製解題 Prompt（貼到任何 LLM）"
                : "Copy Prompt for Any LLM"}
          </span>
        </button>

        {prompt !== null && (
          <button
            type="button"
            onClick={() => setShowPrompt((prev) => !prev)}
            className="text-[11px] font-medium text-zinc-500 hover:text-zinc-800 cursor-pointer ml-auto"
          >
            {showPrompt ? (zh ? "隱藏 Prompt" : "Hide Prompt") : zh ? "檢視 Prompt" : "View Prompt"}
          </button>
        )}
      </div>

      {!llmAvailable && (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Lock size={11} className="shrink-0" />
          {zh
            ? "未偵測到 LLM API Key，「用 LLM API 解釋」已鎖住；可點右邊「複製解題 Prompt」貼到任意瀏覽器 LLM。"
            : "No LLM API key detected; copy the prompt on the right and paste into any browser LLM."}
        </p>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}

      {prompt !== null && showPrompt && (
        <PromptPreviewBox
          title={zh ? "解題 Prompt 預覽" : "Explanation Prompt Preview"}
          prompt={prompt}
          copyLabel={zh ? "重新複製" : "Copy again"}
          onCopy={() => {
            void copyPromptText(prompt);
          }}
        />
      )}

      {explanation !== null && (
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <div
            className="editorial-prose text-sm select-text"
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        </div>
      )}
    </div>
  );
}
