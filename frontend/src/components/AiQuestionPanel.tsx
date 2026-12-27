import { useEffect, useRef, useState } from "react";
import { Check, ClipboardCopy, Loader2, Lock, Sparkles, Wand2 } from "lucide-react";
import { useToast } from "../context/toastContext";
import type { Note, QuizQuestion } from "../types";
import { MENTORION_LANGUAGES, type MentorionLang } from "../i18n";
import { readApiError, type ParseIssue } from "../utils/apiError";
import { copyToClipboard } from "../utils/clipboard";
import {
  getQuestionTypeLabel,
  parseDigitCount,
  QUESTION_TYPE_META,
  type DifficultyStar,
} from "../utils/questionMeta";
import type { QuizMixPreview } from "../utils/adaptiveMix";
import { CustomSelect } from "./CustomSelect";
import { DifficultyPicker } from "./DifficultyPicker";
import { QuestionContentViewer } from "./QuestionContentViewer";
import { tagText } from "../utils/tags";

type AiQuestionType = QuizQuestion["type"];

interface AiQuestionPanelProps {
  note?: Note | null;
  /** Tags for standalone questions; linked ones follow their note. */
  tags?: string[];
  lang: MentorionLang;
  llmAvailable: boolean;
  defaultType: AiQuestionType;
  difficulty: "" | 1 | 2 | 3 | 4 | 5;
  existingQuestionCount?: number;
  onCreated: () => void;
}

const inputClass =
  "w-full px-4 py-3 rounded-xl border border-zinc-200/90 bg-zinc-50/70 focus:bg-white focus:border-zinc-400 focus:outline-none text-sm leading-relaxed";

const QUICK_COUNTS = [3, 5, 10, 15, 20];

/**
 * 「AI 出題」的兩種方式：
 * 1. 用 LLM API（/api/quiz/generate；沒有 API Key 時鎖住）。
 * 2. Prompt Bridge：產生 Prompt（/api/quiz/prompt）貼到任何 LLM，回答貼回後由後端解析驗證（/api/quiz/parse），
 *    先預覽，確認後再存入題庫。
 */
export function AiQuestionPanel({
  note,
  tags,
  lang,
  llmAvailable,
  defaultType,
  difficulty,
  existingQuestionCount,
  onCreated,
}: AiQuestionPanelProps) {
  const zh = lang === "zh-Hant";
  const isStandalone = !note;
  const { showToast } = useToast();
  const [standaloneContent, setStandaloneContent] = useState("");
  const [types, setTypes] = useState<AiQuestionType[]>([defaultType]);
  const [countInput, setCountInput] = useState("3");
  const parsedPromptCount = parseDigitCount(countInput, 1, 100, 1);
  const parsedApiCount = parseDigitCount(countInput, 1, 10, 1);
  // 題目語言（LLM API 與 Prompt 都用）與 Prompt 說明文字的語言；預設都跟介面語言。JSON 格式不受影響。
  const [questionLang, setQuestionLang] = useState<MentorionLang>(lang);
  const [promptLang, setPromptLang] = useState<MentorionLang>(lang);
  const [targetDifficulties, setTargetDifficulties] = useState<DifficultyStar[]>(difficulty ? [difficulty] : []);
  const [avoidDuplicates, setAvoidDuplicates] = useState(true);
  const [busy, setBusy] = useState<"" | "api" | "prompt" | "parse" | "save">("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const [reply, setReply] = useState("");
  const [preview, setPreview] = useState<QuizQuestion[] | null>(null);
  const [issues, setIssues] = useState<ParseIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  // Adaptive 配題：設定開啟且有筆記時，題型與題數由後端依熟練度決定；這裡只顯示後端算好的結果。
  const noteId = note ? note.id : null;
  const [mixPreview, setMixPreview] = useState<QuizMixPreview | null>(null);
  const [useMix, setUseMix] = useState(true);
  useEffect(() => {
    if (noteId === null) return;
    const controller = new AbortController();
    fetch(`/api/quiz/adaptive-mix/preview?note_id=${noteId}&count=${parsedPromptCount}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setMixPreview(data as QuizMixPreview | null))
      .catch(() => {
        if (!controller.signal.aborted) setMixPreview(null);
      });
    return () => controller.abort();
  }, [noteId, parsedPromptCount]);
  const mixOffered = noteId !== null && Boolean(mixPreview?.enabled);
  const mixActive = mixOffered && useMix;

  const typeLabel = (id: string) => getQuestionTypeLabel(id, lang);

  const reset = () => {
    setError(null);
    setSuccess(null);
    setIssues([]);
  };

  const existingCount = isStandalone ? 0 : (existingQuestionCount ?? note?.question_ids?.length ?? 0);
  const includedCount = Math.min(existingCount, 100);

  const effectiveTitle = note
    ? note.title
    : tagText(tags, lang) || (zh ? "獨立題目" : "Standalone Questions");
  const effectiveContent = note ? note.content : standaloneContent.trim();
  const canGenerate = !isStandalone || Boolean(effectiveContent);

  const request = {
    note_id: note ? note.id : null,
    title: effectiveTitle,
    content: effectiveContent,
    count: parsedPromptCount,
    question_types: types,
    adaptive_mix: mixActive,
    difficulties: targetDifficulties,
    language: questionLang,
    avoid_duplicates: !isStandalone && avoidDuplicates,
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
    if (!canGenerate) return;
    reset();
    setBusy("api");
    try {
      const { ok, data } = await post("/api/quiz/generate", {
        ...request,
        count: parsedApiCount,
        ...(isStandalone ? { save_standalone: true, tags: tags ?? [] } : {}),
      });
      if (!ok) throw new Error(readApiError(data, zh ? "AI 生成題目失敗" : "Failed to generate questions").message);
      const n = Array.isArray(data.questions) ? data.questions.length : 0;
      const savedMsg = zh
        ? `已由 AI 生成 ${n} 題並加入題庫`
        : `Generated ${n} question(s) and saved to the bank`;
      setSuccess(savedMsg);
      showToast(savedMsg);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const buildPrompt = async () => {
    if (!canGenerate) return;
    reset();
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    setCopied(false);
    setBusy("prompt");
    try {
      const { ok, data } = await post("/api/quiz/prompt", { ...request, prompt_language: promptLang });
      if (!ok) throw new Error(readApiError(data, zh ? "產生 Prompt 失敗" : "Failed to build prompt").message);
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
    setError(null);
    const ok = await copyToClipboard(prompt);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 2000);
      showToast(
        zh
          ? "已複製 Prompt"
          : "Prompt copied",
      );
    } else {
      const msg = zh ? "無法存取剪貼簿，請手動選取文字複製" : "Clipboard unavailable; select the text and copy manually.";
      setError(msg);
      showToast(msg, "error");
    }
  };

  const parseReply = async (save: boolean) => {
    reset();
    setBusy(save ? "save" : "parse");
    try {
      const { ok, data } = await post("/api/quiz/parse", {
        note_id: note ? note.id : null,
        ...(isStandalone ? { standalone: true, tags: tags ?? [] } : {}),
        text: reply,
        save,
      });
      if (!ok) {
        const detail = readApiError(data, zh ? "解析失敗" : "Parsing failed");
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
        const savedMsg = zh
          ? `已存入 ${data.added} 題${data.skipped ? `（${data.skipped} 題和現有題目重複，已略過）` : ""}`
          : `Saved ${data.added} question(s)${data.skipped ? ` (${data.skipped} duplicate(s) skipped)` : ""}`;
        setSuccess(savedMsg);
        showToast(savedMsg);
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
    <div className="space-y-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 shadow-[0_1px_3px_rgba(15,23,42,0.03)] p-5">
      {isStandalone && (
        <div className="space-y-2">
          <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
            {zh ? "出題素材 / 主題說明" : "Source Material / Topic"}
          </label>
          <textarea
            rows={4}
            value={standaloneContent}
            onChange={(e) => setStandaloneContent(e.target.value)}
            placeholder={
              zh
                ? "貼上學習內容、摘要、原文或想考的主題說明（必填，AI 將依此出題）..."
                : "Paste study material, excerpt, or describe the topic to generate questions from..."
            }
            className={`${inputClass} bg-white`}
          />
        </div>
      )}

      {mixOffered && mixPreview && (
        <button
          type="button"
          role="checkbox"
          aria-checked={useMix}
          onClick={() => setUseMix((prev) => !prev)}
          className="w-full flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-white hover:border-zinc-300 px-3.5 py-2.5 text-left transition-all cursor-pointer"
        >
          <span
            aria-hidden="true"
            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
              useMix ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white text-transparent"
            }`}
          >
            <Check size={11} strokeWidth={3} />
          </span>
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="block text-xs font-medium text-zinc-900">
              {zh
                ? `Adaptive 配題（這篇筆記的熟練度 ${mixPreview.mastery_level}/6）`
                : `Adaptive mix (this note's mastery: ${mixPreview.mastery_level}/6)`}
            </span>
            <span className="block text-[11px] text-zinc-500">
              {useMix
                ? mixPreview.items.map((i) => `${typeLabel(i.type)} ${i.count}`).join(zh ? "、" : ", ")
                : zh
                  ? "這次改為自己選題型"
                  : "Choosing question types yourself this time"}
            </span>
            {useMix && parsedPromptCount > parsedApiCount && (
              <span className="block text-[11px] text-zinc-500">
                {zh
                  ? `用 LLM API 產生時一次最多 ${parsedApiCount} 題，會用同樣的比例重新分配。`
                  : `LLM API generation is limited to ${parsedApiCount} questions, split by the same percentages.`}
              </span>
            )}
          </span>
        </button>
      )}

      {!mixActive && (
      <div className="space-y-2">
        <span className="text-xs font-semibold tracking-wide text-zinc-500 block">
          {zh ? "AI 出題的題型（可多選）" : "Question types (multi-select)"}
        </span>
        <div className="flex flex-wrap gap-2">
          {QUESTION_TYPE_META.map((t) => {
            const active = types.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  setTypes((cur) => (active ? (cur.length > 1 ? cur.filter((x) => x !== t.id) : cur) : [...cur, t.id]))
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                  active
                    ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                    : "bg-white text-zinc-700 border-zinc-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-zinc-300 hover:bg-zinc-50"
                }`}
              >
                {zh ? t.zh : t.en}
              </button>
            );
          })}
        </div>
      </div>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wide text-zinc-500">
          <span>{zh ? "題數" : "Count"}</span>
          <div className="inline-flex items-center gap-1">
            {QUICK_COUNTS.map((c) => {
              const active = countInput.trim() === String(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCountInput(String(c))}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition-all cursor-pointer ${
                    active
                      ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                      : "bg-white text-zinc-600 border-zinc-200/80 hover:border-zinc-300 hover:bg-zinc-50"
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            inputMode="numeric"
            aria-label={zh ? "題數" : "Count"}
            value={countInput}
            onChange={(e) => setCountInput(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setCountInput(String(parsedPromptCount))}
            placeholder="1-100"
            className="w-16 px-2.5 py-1 rounded-lg border border-zinc-200/90 bg-white text-xs font-mono text-zinc-900 focus:border-zinc-400 focus:outline-none shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
          />
        </div>
        <div className="flex items-center gap-2.5 text-xs font-semibold tracking-wide text-zinc-500">
          <span>{zh ? "題目語言" : "Question language"}</span>
          <CustomSelect
            size="sm"
            className="min-w-[128px]"
            ariaLabel={zh ? "題目語言" : "Question language"}
            value={questionLang}
            onChange={(val) => setQuestionLang(val as MentorionLang)}
            options={MENTORION_LANGUAGES}
          />
        </div>
        <div
          className="flex items-center gap-2.5 text-xs font-semibold tracking-wide text-zinc-500"
          title={zh ? "只影響 Prompt 裡寫給 LLM 的說明文字，回傳的 JSON 格式不變" : "Only the instructions in the prompt; the JSON format stays the same"}
        >
          <span>{zh ? "Prompt 說明語言" : "Prompt language"}</span>
          <CustomSelect
            size="sm"
            className="min-w-[128px]"
            ariaLabel={zh ? "Prompt 說明語言" : "Prompt language"}
            value={promptLang}
            onChange={(val) => setPromptLang(val as MentorionLang)}
            options={MENTORION_LANGUAGES}
          />
        </div>
      </div>

      <DifficultyPicker lang={lang} value={targetDifficulties} onChange={setTargetDifficulties} />

      {!isStandalone && (
      <button
        type="button"
        role="checkbox"
        aria-checked={avoidDuplicates}
        onClick={() => setAvoidDuplicates((prev) => !prev)}
        className="w-full flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-white hover:border-zinc-300 px-3.5 py-2.5 text-left transition-all cursor-pointer"
      >
        <span
          aria-hidden="true"
          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
            avoidDuplicates ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white text-transparent"
          }`}
        >
          <Check size={11} strokeWidth={3} />
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-xs font-medium text-zinc-900">
            {zh ? "避免重複或類似題目" : "Avoid duplicate or similar questions"}
          </span>
          <span className="block text-[11px] text-zinc-500">
            {existingCount > 0
              ? zh
                ? `自動將本篇既有 ${includedCount}${existingCount > 100 ? ` / ${existingCount}` : ""} 題寫入 Prompt，避免重複或換句話說`
                : `Includes ${includedCount}${existingCount > 100 ? ` / ${existingCount}` : ""} existing question(s) in the prompt to avoid repeats or paraphrases`
              : zh
                ? "本篇目前尚無既有題目（未來累積題目後會自動帶入）"
                : "No existing questions on this note yet (future questions will be included automatically)"}
          </span>
        </span>
      </button>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative group">
          <button
            type="button"
            disabled={!llmAvailable || !canGenerate || busy !== ""}
            onClick={() => void generateWithApi()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer shadow-xs transition-all"
          >
            {busy === "api" ? <Loader2 size={13} className="animate-spin" /> : llmAvailable ? <Sparkles size={13} /> : <Lock size={12} />}
            <span>{zh ? "用 LLM API 產生" : "Generate with LLM API"}</span>
          </button>
        </div>
        <button
          type="button"
          disabled={!canGenerate || busy !== ""}
          onClick={() => void buildPrompt()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-900 text-xs font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all"
        >
          {busy === "prompt" ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          <span>{zh ? "產生 Prompt（貼到任何 LLM）" : "Build prompt for any LLM"}</span>
        </button>
      </div>
      {!canGenerate && (
        <p className="text-[11px] text-zinc-500">
          {zh
            ? "請先在上方輸入出題素材或主題說明，即可透過 LLM API 或 Prompt Bridge 出題。"
            : "Enter source material or a topic above to generate questions via LLM API or Prompt Bridge."}
        </p>
      )}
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
                className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 text-xs font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                {copied ? <Check size={12} /> : <ClipboardCopy size={12} />}
                {copied ? (zh ? "已複製" : "Copied") : zh ? "複製" : "Copy"}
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
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer shadow-xs"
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
                <QuestionContentViewer question={q} lang={lang} compact />
              </li>
            ))}
          </ol>
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() => void parseReply(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer shadow-xs"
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
