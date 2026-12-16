import { useState } from "react";
import { Check, Loader2, Lock, Send, Sparkles, Wand2 } from "lucide-react";
import { useToast } from "../context/toastContext";
import type { MentorionLang } from "../i18n";
import type { Note, QuizQuestion } from "../types";
import { readApiError } from "../utils/apiError";
import { copyToClipboard } from "../utils/clipboard";
import { resolveFreeTextReference } from "../utils/quizSelection";
import { PromptPreviewBox } from "./PromptPreviewBox";

interface QuestionGradeDrawerProps {
  open: boolean;
  onClose: () => void;
  note: Note;
  question: QuizQuestion;
  userAnswer: string;
  lang: MentorionLang;
  llmAvailable: boolean;
  grading: boolean;
  locked: boolean;
  onGradeWithApi: () => Promise<void> | void;
}

/**
 * 簡答／開放／申論題「AI 評比」雙軌抽屜：
 * 1. 用設定中的 LLM / Local LLM 直接依題目、參考解答與學生作答評分（POST /api/quiz/grade-essay）。
 * 2. 產生並預覽／複製完整評分 Prompt（POST /api/quiz/grade-essay-prompt），免 API Key 亦可貼到任意 LLM 評比。
 */
export function QuestionGradeDrawer({
  open,
  onClose,
  note,
  question,
  userAnswer,
  lang,
  llmAvailable,
  grading,
  locked,
  onGradeWithApi,
}: QuestionGradeDrawerProps) {
  const zh = lang === "zh-Hant";
  const { showToast } = useToast();
  const [busyPrompt, setBusyPrompt] = useState(false);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasAnswer = Boolean(userAnswer.trim());

  const buildPayload = () => {
    const ownerNoteId =
      question.owner_note_id ?? (note.id > 0 ? note.id : null);
    const ownerTitle =
      question.owner_note_title ||
      question.former_note_title ||
      question.category ||
      (note.id > 0 ? note.title : zh ? "獨立題目" : "Standalone Question");
    // Pass inline content only when it matches this question's owner note; otherwise backend loads by note_id.
    const ownerContent =
      ownerNoteId !== null && ownerNoteId === note.id ? note.content : "";
    const { reference_answer, reference_points } = resolveFreeTextReference(question);
    return {
      note_id: ownerNoteId,
      title: ownerTitle,
      content: ownerContent,
      prompt: question.prompt,
      user_answer: userAnswer.trim(),
      reference_answer,
      reference_points,
      language: lang,
    };
  };

  const copyPromptText = async (text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      showToast(
        zh
          ? "已複製 AI 評比 Prompt，可貼到任何 LLM"
          : "Grading prompt copied. Paste it into any LLM.",
      );
    } else {
      showToast(
        zh
          ? "無法存取剪貼簿，請從下方預覽手動複製"
          : "Clipboard unavailable; copy manually from the preview below.",
        "error",
      );
    }
  };

  const buildAndCopyPrompt = async () => {
    if (!hasAnswer) return;
    setError(null);
    setCopied(false);
    setBusyPrompt(true);
    try {
      const res = await fetch("/api/quiz/grade-essay-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          readApiError(data, zh ? "產生評比 Prompt 失敗" : "Failed to build grading prompt").message,
        );
      }
      const nextPrompt = String(data.prompt || "");
      setPrompt(nextPrompt);
      setShowPrompt(true);
      await copyPromptText(nextPrompt);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPrompt(false);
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
          <span>{zh ? "AI 評比" : "AI Grading"}</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] text-zinc-400 hover:text-zinc-700 cursor-pointer"
        >
          {zh ? "收合" : "Hide"}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!llmAvailable || grading || locked || !hasAnswer}
          onClick={() => void onGradeWithApi()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
        >
          {grading ? (
            <Loader2 size={12} className="animate-spin" />
          ) : llmAvailable ? (
            <Send size={12} />
          ) : (
            <Lock size={11} />
          )}
          <span>{zh ? "用 LLM 評分" : "Grade with LLM"}</span>
        </button>

        <button
          type="button"
          disabled={busyPrompt || !hasAnswer}
          onClick={() => void buildAndCopyPrompt()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-800 text-xs font-medium cursor-pointer transition-colors"
        >
          {busyPrompt ? (
            <Loader2 size={12} className="animate-spin" />
          ) : copied ? (
            <Check size={12} />
          ) : (
            <Wand2 size={12} />
          )}
          <span>
            {copied
              ? zh
                ? "已複製評分 Prompt"
                : "Grading Prompt Copied"
              : zh
                ? "生成評分 Prompt"
                : "Generate Grading Prompt"}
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

      {!hasAnswer ? (
        <p className="text-[11px] text-zinc-500">
          {zh
            ? "請先在上方輸入你的作答內容，即可進行 LLM 評分或生成評分 Prompt。"
            : "Write your answer above first to run LLM grading or generate a grading prompt."}
        </p>
      ) : !llmAvailable ? (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Lock size={11} className="shrink-0" />
          {zh
            ? "未偵測到 LLM API Key，「用 LLM 評分」已鎖住；可點右邊「生成評分 Prompt」檢視並貼到任意 LLM。"
            : "No LLM API key detected; click Generate Grading Prompt to inspect and paste into any LLM."}
        </p>
      ) : null}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}

      {prompt !== null && showPrompt && (
        <PromptPreviewBox
          title={zh ? "AI 評比 Prompt 預覽" : "AI Grading Prompt Preview"}
          prompt={prompt}
          copyLabel={zh ? "重新複製" : "Copy again"}
          onCopy={() => {
            void copyPromptText(prompt);
          }}
        />
      )}
    </div>
  );
}
