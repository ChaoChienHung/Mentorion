import { useState } from "react";
import { Check, Loader2, Lock, Plus, Sparkles, Wand2 } from "lucide-react";
import { useToast } from "../context/toastContext";
import type { MentorionLang } from "../i18n";
import type { QuizQuestion } from "../types";
import { readApiError, type ParseIssue } from "../utils/apiError";
import { copyToClipboard } from "../utils/clipboard";
import { PromptPreviewBox } from "./PromptPreviewBox";

interface QuestionRemediateDrawerProps {
  open: boolean;
  onClose: () => void;
  noteId: number;
  missedPrompt: string;
  userAnswer: string;
  gapNotes?: string;
  lang: MentorionLang;
  llmAvailable: boolean;
  onAddedQuestions: (added: QuizQuestion[]) => void;
}

/**
 * 錯題／弱點「AI 補強出題」雙軌抽屜：
 * 1. 用 LLM API 立即補強（POST /api/coach/remediate；無 Key 時鎖住）。
 * 2. 複製補強 Prompt（POST /api/coach/remediate-prompt），貼到任何瀏覽器 LLM 後將 JSON 貼回並經 /api/quiz/parse 寫入。
 */
export function QuestionRemediateDrawer({
  open,
  onClose,
  noteId,
  missedPrompt,
  userAnswer,
  gapNotes = "",
  lang,
  llmAvailable,
  onAddedQuestions,
}: QuestionRemediateDrawerProps) {
  const zh = lang === "zh-Hant";
  const { showToast } = useToast();
  const [busy, setBusy] = useState<"" | "api" | "prompt" | "parse">("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reply, setReply] = useState("");
  const [issues, setIssues] = useState<ParseIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [addedMsg, setAddedMsg] = useState<string | null>(null);

  const handleApiRemediate = async () => {
    setError(null);
    setAddedMsg(null);
    setIssues([]);
    setBusy("api");
    try {
      const res = await fetch("/api/coach/remediate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: noteId,
          missed_prompt: missedPrompt,
          user_answer: userAnswer,
          gap_notes: gapNotes,
          count: 2,
          language: lang,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          readApiError(data, zh ? "AI 補強出題失敗" : "Failed to generate remediation questions").message,
        );
      }
      const added = (data.added_questions || []) as QuizQuestion[];
      if (added.length > 0) {
        onAddedQuestions(added);
      }
      const savedMsg = zh
        ? `已生成 ${added.length} 題補強題目並加入本次練習與題庫`
        : `Added ${added.length} follow-up question(s) to this session and the bank`;
      setAddedMsg(savedMsg);
      showToast(savedMsg);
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
          ? "已複製補強 Prompt，貼到任何 LLM 後再將 JSON 貼回下方"
          : "Remediation prompt copied. Paste it into any LLM, then paste the JSON reply below.",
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

  const handleBuildAndCopyPrompt = async () => {
    setError(null);
    setAddedMsg(null);
    setCopied(false);
    setIssues([]);
    setBusy("prompt");
    try {
      const res = await fetch("/api/coach/remediate-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: noteId,
          missed_prompt: missedPrompt,
          user_answer: userAnswer,
          gap_notes: gapNotes,
          count: 2,
          language: lang,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          readApiError(data, zh ? "產生補強 Prompt 失敗" : "Failed to build remediation prompt").message,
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

  const handleParseAndSave = async () => {
    if (!reply.trim()) return;
    setError(null);
    setAddedMsg(null);
    setIssues([]);
    setBusy("parse");
    try {
      const res = await fetch("/api/quiz/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: noteId,
          text: reply,
          save: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const parsedErr = readApiError(data, zh ? "解析失敗" : "Failed to parse questions");
        setIssues(parsedErr.issues);
        throw new Error(
          parsedErr.issues.length
            ? zh
              ? "格式驗證未通過，請依下方提示修正後再試"
              : "Validation failed. Fix the issues below and retry."
            : parsedErr.message,
        );
      }
      const added = (data.questions || []) as QuizQuestion[];
      if (added.length > 0) {
        onAddedQuestions(added);
      }
      setReply("");
      const savedMsg = zh
        ? `已加入 ${data.added ?? added.length} 題補強題目至本次練習與題庫${
            data.skipped ? `（${data.skipped} 題重複已略過）` : ""
          }`
        : `Added ${data.added ?? added.length} follow-up question(s)${
            data.skipped ? ` (${data.skipped} duplicate(s) skipped)` : ""
          }`;
      setAddedMsg(savedMsg);
      showToast(savedMsg);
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
          <span>{zh ? "AI 弱點補強出題" : "Weak-Spot Follow-up Practice"}</span>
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
          disabled={!llmAvailable || busy !== ""}
          onClick={() => void handleApiRemediate()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
        >
          {busy === "api" ? (
            <Loader2 size={12} className="animate-spin" />
          ) : llmAvailable ? (
            <Sparkles size={12} />
          ) : (
            <Lock size={11} />
          )}
          <span>{zh ? "用 LLM API 立即補強" : "Generate via LLM API"}</span>
        </button>

        <button
          type="button"
          disabled={busy !== ""}
          onClick={() => void handleBuildAndCopyPrompt()}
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
                ? "已複製補強 Prompt"
                : "Prompt Copied"
              : zh
                ? "複製補強 Prompt（貼到任何 LLM）"
                : "Copy Remediation Prompt"}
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
            ? "未偵測到 LLM API Key，「用 LLM API 立即補強」已鎖住；可點「複製補強 Prompt」貼到瀏覽器 LLM 後將 JSON 貼回下方。"
            : "No LLM API key detected; copy the prompt and paste the JSON reply below."}
        </p>
      )}

      {prompt !== null && showPrompt && (
        <PromptPreviewBox
          title={zh ? "補強 Prompt 預覽" : "Remediation Prompt Preview"}
          prompt={prompt}
          copyLabel={zh ? "重新複製" : "Copy again"}
          maxHeightClass="max-h-48"
          onCopy={() => {
            void copyPromptText(prompt);
          }}
        />
      )}

      {prompt !== null && (
        <div className="space-y-2 pt-1">
          <textarea
            rows={4}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder={
              zh
                ? '貼上外部 LLM 回覆的 JSON（{"questions": [...]}），點擊下方按鈕加入本次練習與題庫'
                : 'Paste the external LLM JSON reply ({"questions": [...]}) to add to this session and bank'
            }
            className="w-full px-3 py-2 rounded-xl border border-zinc-200/90 bg-white focus:border-zinc-400 focus:outline-none text-xs font-mono text-zinc-800 placeholder:text-zinc-400"
          />
          <button
            type="button"
            disabled={busy !== "" || !reply.trim()}
            onClick={() => void handleParseAndSave()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer transition-colors"
          >
            {busy === "parse" ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
            <span>{zh ? "解析並加入本次練習與題庫" : "Parse & Add Follow-up Questions"}</span>
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 space-y-1">
          <div>{error}</div>
          {issues.length > 0 && (
            <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
              {issues.map((iss, i) => (
                <li key={i}>
                  {iss.index !== null ? `#${iss.index} ` : ""}
                  {iss.field ? `[${iss.field}] ` : ""}
                  {iss.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {addedMsg && (
        <div className="rounded-lg border border-zinc-900/15 bg-white px-3 py-2 text-xs font-medium text-zinc-800">
          {addedMsg}
        </div>
      )}
    </div>
  );
}
