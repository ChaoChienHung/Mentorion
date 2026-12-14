import { useState } from "react";
import { Check, ClipboardCopy, Loader2, Lock, Sparkles, Wand2 } from "lucide-react";
import type { Note, QuizQuestion } from "../types";
import { MENTORION_LANGUAGES, type MentorionLang } from "../i18n";

type AiQuestionType =
  | "mcq"
  | "multi_select"
  | "fill_in_blank"
  | "true_false"
  | "short_answer"
  | "open"
  | "short_essay"
  | "essay";

interface ParseIssue {
  index: number | null;
  field: string;
  message: string;
}

interface AiQuestionPanelProps {
  note: Note;
  lang: MentorionLang;
  llmAvailable: boolean;
  defaultType: AiQuestionType;
  difficulty: "" | 1 | 2 | 3 | 4 | 5;
  onCreated: () => void;
}

const TYPES: { id: AiQuestionType; zh: string; en: string }[] = [
  { id: "mcq", zh: "選擇題", en: "MCQ" },
  { id: "multi_select", zh: "多選題", en: "Multi-select" },
  { id: "fill_in_blank", zh: "填空題", en: "Fill in the Blanks" },
  { id: "true_false", zh: "是非題", en: "True / False" },
  { id: "short_answer", zh: "簡答題", en: "Short Answer" },
  { id: "open", zh: "開放題", en: "Open" },
  { id: "short_essay", zh: "短申論", en: "Short Essay" },
  { id: "essay", zh: "申論題", en: "Essay" },
];

const inputClass =
  "w-full px-4 py-3 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm leading-relaxed";

const selectClass =
  "px-3 py-1.5 rounded-xl border border-zinc-200 bg-white text-sm font-normal text-zinc-900 focus:border-zinc-900 focus:outline-none cursor-pointer";

/** Unified error body: `{ detail, code, issues? }` (issues come from /api/quiz/parse). */
function readDetail(data: unknown, fallback: string): { message: string; issues: ParseIssue[] } {
  const body = data as { detail?: unknown; issues?: ParseIssue[] };
  const detail = body?.detail;
  if (typeof detail === "string") return { message: detail, issues: Array.isArray(body.issues) ? body.issues : [] };
  if (detail && typeof detail === "object" && "issues" in detail) {
    const d = detail as { message?: string; issues?: ParseIssue[] };
    return { message: d.message || fallback, issues: d.issues || [] };
  }
  return { message: fallback, issues: [] };
}

/**
 * 「AI 出題」的兩種方式：
 * 1. 用 LLM API（/api/quiz/generate；沒有 API Key 時鎖住）。
 * 2. Prompt Bridge：產生 Prompt（/api/quiz/prompt）貼到任何 LLM，回答貼回後由後端解析驗證（/api/quiz/parse），
 *    先預覽，確認後再存入題庫。
 */
export function AiQuestionPanel({ note, lang, llmAvailable, defaultType, difficulty, onCreated }: AiQuestionPanelProps) {
  const zh = lang === "zh-Hant";
  const [types, setTypes] = useState<AiQuestionType[]>([defaultType]);
  const [count, setCount] = useState(3);
  // 題目語言（LLM API 與 Prompt 都用）與 Prompt 說明文字的語言；預設都跟介面語言。JSON 格式不受影響。
  const [questionLang, setQuestionLang] = useState<MentorionLang>(lang);
  const [promptLang, setPromptLang] = useState<MentorionLang>(lang);
  const [busy, setBusy] = useState<"" | "api" | "prompt" | "parse" | "save">("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [preview, setPreview] = useState<QuizQuestion[] | null>(null);
  const [issues, setIssues] = useState<ParseIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const typeLabel = (id: string) => {
    const meta = TYPES.find((t) => t.id === id);
    return meta ? (zh ? meta.zh : meta.en) : id;
  };

  const reset = () => {
    setError(null);
    setSuccess(null);
    setIssues([]);
  };

  const request = {
    note_id: note.id,
    title: note.title,
    content: note.content,
    count,
    question_types: types,
    difficulty: difficulty || undefined,
    language: questionLang,
  };

  const post = async (url: string, body: unknown) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  };

  const generateWithApi = async () => {
    reset();
    setBusy("api");
    try {
      const { ok, data } = await post("/api/quiz/generate", request);
      if (!ok) throw new Error(readDetail(data, zh ? "AI 生成題目失敗" : "Failed to generate questions").message);
      const n = Array.isArray(data.questions) ? data.questions.length : 0;
      setSuccess(zh ? `已由 AI 生成 ${n} 題並加入題庫` : `Generated ${n} question(s) and saved to the bank`);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const buildPrompt = async () => {
    reset();
    setBusy("prompt");
    try {
      const { ok, data } = await post("/api/quiz/prompt", { ...request, prompt_language: promptLang });
      if (!ok) throw new Error(readDetail(data, zh ? "產生 Prompt 失敗" : "Failed to build prompt").message);
      setPrompt(data.prompt);
      setPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const copyPrompt = async () => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setSuccess(zh ? "已複製，貼到任何 LLM（Gemini、ChatGPT、Claude…），再把回答貼到下面" : "Copied. Paste it into any LLM, then paste the reply below.");
    } catch {
      setError(zh ? "無法存取剪貼簿，請手動選取文字複製" : "Clipboard unavailable; select the text and copy manually.");
    }
  };

  const parseReply = async (save: boolean) => {
    reset();
    setBusy(save ? "save" : "parse");
    try {
      const { ok, data } = await post("/api/quiz/parse", { note_id: note.id, text: reply, save });
      if (!ok) {
        const detail = readDetail(data, zh ? "解析失敗" : "Parsing failed");
        setIssues(detail.issues);
        setPreview(null);
        throw new Error(
          detail.issues.length
            ? zh
              ? "解析失敗，修正下面的錯誤後再試一次（可以直接改貼上的文字）"
              : "Parsing failed. Fix the issues below (you can edit the pasted text) and retry."
            : detail.message,
        );
      }
      if (save) {
        setSuccess(
          zh
            ? `已存入 ${data.added} 題${data.skipped ? `（${data.skipped} 題和現有題目重複，已略過）` : ""}`
            : `Saved ${data.added} question(s)${data.skipped ? ` (${data.skipped} duplicate(s) skipped)` : ""}`,
        );
        setPreview(null);
        setReply("");
        onCreated();
      } else {
        setPreview(data.questions as QuizQuestion[]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-zinc-200 bg-zinc-50/60 p-4">
      <div className="space-y-2">
        <span className="text-xs font-semibold tracking-wide text-zinc-500 block">
          {zh ? "AI 出題的題型（可多選）" : "Question types (multi-select)"}
        </span>
        <div className="flex flex-wrap gap-2">
          {TYPES.map((t) => {
            const active = types.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  setTypes((cur) => (active ? (cur.length > 1 ? cur.filter((x) => x !== t.id) : cur) : [...cur, t.id]))
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                  active ? "bg-zinc-950 text-white border-zinc-950" : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
                }`}
              >
                {zh ? t.zh : t.en}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <label className="flex items-center gap-3 text-xs font-semibold tracking-wide text-zinc-500">
          {zh ? "題數" : "Count"}
          <input
            type="number"
            min={1}
            max={10}
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
            className="w-20 px-3 py-1.5 rounded-xl border border-zinc-200 bg-white text-sm font-mono text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>
        <label className="flex items-center gap-3 text-xs font-semibold tracking-wide text-zinc-500">
          {zh ? "題目語言" : "Question language"}
          <select
            value={questionLang}
            onChange={(e) => setQuestionLang(e.target.value as MentorionLang)}
            className={selectClass}
          >
            {MENTORION_LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label
          className="flex items-center gap-3 text-xs font-semibold tracking-wide text-zinc-500"
          title={zh ? "只影響 Prompt 裡寫給 LLM 的說明文字，回傳的 JSON 格式不變" : "Only the instructions in the prompt; the JSON format stays the same"}
        >
          {zh ? "Prompt 說明語言" : "Prompt language"}
          <select
            value={promptLang}
            onChange={(e) => setPromptLang(e.target.value as MentorionLang)}
            className={selectClass}
          >
            {MENTORION_LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative group">
          <button
            type="button"
            disabled={!llmAvailable || busy !== ""}
            onClick={() => void generateWithApi()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
          >
            {busy === "api" ? <Loader2 size={13} className="animate-spin" /> : llmAvailable ? <Sparkles size={13} /> : <Lock size={12} />}
            <span>{zh ? "用 LLM API 產生" : "Generate with LLM API"}</span>
          </button>
        </div>
        <button
          type="button"
          disabled={busy !== ""}
          onClick={() => void buildPrompt()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-300 bg-white hover:border-zinc-900 disabled:opacity-40 text-zinc-900 text-xs font-medium cursor-pointer transition-colors"
        >
          {busy === "prompt" ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          <span>{zh ? "產生 Prompt（貼到任何 LLM）" : "Build prompt for any LLM"}</span>
        </button>
      </div>
      {!llmAvailable && (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Lock size={11} className="shrink-0" />
          {zh
            ? "未偵測到任何 LLM API Key，「用 LLM API 產生」已鎖住；可在設定加入 Key，或改用「產生 Prompt」。"
            : "No LLM API key detected, so LLM API generation is locked. Add a key in Settings or use the prompt instead."}
        </p>
      )}

      {prompt !== null && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-wide text-zinc-500">
                {zh ? "1. 複製 Prompt，貼到任何 LLM" : "1. Copy the prompt into any LLM"}
              </span>
              <button
                type="button"
                onClick={() => void copyPrompt()}
                className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium cursor-pointer"
              >
                <ClipboardCopy size={12} />
                {zh ? "複製" : "Copy"}
              </button>
            </div>
            <textarea
              readOnly
              rows={6}
              value={prompt}
              aria-label={zh ? "出題 Prompt" : "Question prompt"}
              onFocus={(e) => e.currentTarget.select()}
              className={`${inputClass} font-mono text-xs`}
            />
          </div>
          <div className="space-y-1.5">
            <span className="text-xs font-semibold tracking-wide text-zinc-500 block">
              {zh ? "2. 把 LLM 的回答整段貼回來（可以含 ```json 區塊）" : "2. Paste the whole reply back (```json fences are fine)"}
            </span>
            <textarea
              rows={6}
              value={reply}
              aria-label={zh ? "LLM 的回答" : "LLM reply"}
              onChange={(e) => {
                setReply(e.target.value);
                setPreview(null);
              }}
              placeholder={'```json\n{"questions": [...]}\n```'}
              className={`${inputClass} font-mono text-xs`}
            />
          </div>
          <button
            type="button"
            disabled={!reply.trim() || busy !== ""}
            onClick={() => void parseReply(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
          >
            {busy === "parse" && <Loader2 size={13} className="animate-spin" />}
            {zh ? "解析並預覽" : "Parse & preview"}
          </button>
        </div>
      )}

      {issues.length > 0 && (
        <ul className="space-y-1 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {issues.map((issue, i) => (
            <li key={i}>
              <span className="font-mono font-semibold">
                {issue.index ? (zh ? `第 ${issue.index} 題` : `Q${issue.index}`) : zh ? "回答" : "Reply"}
                {issue.field ? ` · ${issue.field}` : ""}
              </span>{" "}
              {issue.message}
            </li>
          ))}
        </ul>
      )}

      {preview && (
        <div className="space-y-3">
          <span className="text-xs font-semibold tracking-wide text-zinc-500 block">
            {zh ? `預覽（${preview.length} 題）` : `Preview (${preview.length})`}
          </span>
          <ol className="space-y-2">
            {preview.map((q, i) => (
              <li key={i} className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                  <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-700">{typeLabel(q.type)}</span>
                  {q.difficulty ? <span className="font-mono">{q.difficulty}★</span> : null}
                </div>
                <p className="text-zinc-900">{q.prompt}</p>
                {q.options && (
                  <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-600">
                    {q.options.map((o) => (
                      <li key={o} className={String(q.answer) === o ? "font-semibold text-emerald-700" : ""}>
                        {String(q.answer) === o && <Check size={11} className="inline mr-0.5" />}
                        {o}
                      </li>
                    ))}
                  </ul>
                )}
                {q.blanks && <p className="text-xs text-emerald-700">{zh ? "答案：" : "Answers: "}{q.blanks.join(" / ")}</p>}
                {!q.options && !q.blanks && q.answer !== undefined && q.answer !== null && (
                  <p className="text-xs text-emerald-700">{zh ? "答案：" : "Answer: "}{String(q.answer)}</p>
                )}
                {q.explanation && <p className="text-xs text-zinc-500">{q.explanation}</p>}
              </li>
            ))}
          </ol>
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() => void parseReply(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
          >
            {busy === "save" ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
            {zh ? `存入題庫（${preview.length} 題）` : `Save ${preview.length} to question bank`}
          </button>
        </div>
      )}

      {error && <p className="text-xs text-rose-600">{error}</p>}
      {success && <p className="text-xs text-emerald-700">{success}</p>}
    </div>
  );
}
