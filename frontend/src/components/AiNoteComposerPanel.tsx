import { useMemo, useState } from "react";
import { Check, ClipboardCopy, Eye, FileCode2, Loader2, Lock, Sparkles, Wand2 } from "lucide-react";
import type { QuizQuestion } from "../types";
import { MENTORION_LANGUAGES, type MentorionLang } from "../i18n";
import { renderMentorionMarkdown } from "../utils/markdown";
import { readApiError, type ParseIssue } from "../utils/apiError";
import { getQuestionTypeLabel, QUESTION_TYPE_META } from "../utils/questionMeta";
import { CustomSelect } from "./CustomSelect";

type AiQuestionType = QuizQuestion["type"];

export interface StructuredNoteDraft {
  title: string;
  category: string;
  content: string;
  questions: QuizQuestion[];
  warnings?: string[];
}

interface AiNoteComposerPanelProps {
  lang: MentorionLang;
  llmAvailable: boolean;
  initialTitleHint?: string;
  initialCategoryHint?: string;
  savingNote: boolean;
  onSaveDirect: (draft: StructuredNoteDraft) => Promise<void>;
  onLoadIntoEditor: (draft: StructuredNoteDraft) => void;
  onCancel: () => void;
}

const DIFFICULTIES: { value: "" | 1 | 2 | 3 | 4 | 5; zh: string; en: string }[] = [
  { value: "", zh: "不指定", en: "Auto" },
  { value: 1, zh: "1★", en: "1★" },
  { value: 2, zh: "2★", en: "2★" },
  { value: 3, zh: "3★", en: "3★" },
  { value: 4, zh: "4★", en: "4★" },
  { value: 5, zh: "5★", en: "5★" },
];

const inputClass =
  "w-full px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 focus:bg-white focus:border-zinc-400 focus:outline-none text-sm leading-relaxed";

export function AiNoteComposerPanel({
  lang,
  llmAvailable,
  initialTitleHint = "",
  initialCategoryHint = "",
  savingNote,
  onSaveDirect,
  onLoadIntoEditor,
  onCancel,
}: AiNoteComposerPanelProps) {
  const zh = lang === "zh-Hant";
  const [titleHint, setTitleHint] = useState(initialTitleHint);
  const [categoryHint, setCategoryHint] = useState(initialCategoryHint);
  const [sourceMaterial, setSourceMaterial] = useState("");
  const [noteLang, setNoteLang] = useState<MentorionLang>(lang);
  const [promptLang, setPromptLang] = useState<MentorionLang>(lang);

  const [includeQuestions, setIncludeQuestions] = useState(false);
  const [questionLang, setQuestionLang] = useState<MentorionLang>(lang);
  const [questionTypes, setQuestionTypes] = useState<AiQuestionType[]>(["mcq", "short_answer"]);
  const [questionCount, setQuestionCount] = useState(5);
  const [difficulty, setDifficulty] = useState<"" | 1 | 2 | 3 | 4 | 5>("");

  const [busy, setBusy] = useState<"" | "api" | "prompt" | "parse">("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [preview, setPreview] = useState<StructuredNoteDraft | null>(null);
  const [previewTab, setPreviewTab] = useState<"rendered" | "raw">("rendered");
  const [issues, setIssues] = useState<ParseIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const typeLabel = (id: string) => getQuestionTypeLabel(id, lang);

  const resetFeedback = () => {
    setError(null);
    setSuccess(null);
    setIssues([]);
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

  const handleGenerateWithApi = async () => {
    if (!sourceMaterial.trim()) return;
    resetFeedback();
    setBusy("api");
    try {
      const { ok, data } = await post("/api/library/notes/ai-generate", {
        source_material: sourceMaterial,
        title_hint: titleHint.trim() || undefined,
        category_hint: categoryHint.trim() || undefined,
        include_questions: includeQuestions,
        question_count: questionCount,
        question_types: questionTypes,
        difficulty: difficulty || undefined,
        language: noteLang,
        question_language: questionLang,
      });
      if (!ok) {
        throw new Error(
          readApiError(data, zh ? "AI 結構化整理失敗" : "Failed to structure note via LLM API").message,
        );
      }
      const result = data as StructuredNoteDraft;
      setPreview(result);
      setPreviewTab("rendered");
      setSuccess(
        zh
          ? `已完成結構化整理${result.questions.length ? `（含 ${result.questions.length} 題測驗題）` : ""}，請預覽確認後存入。`
          : `Structured note ready${result.questions.length ? ` (${result.questions.length} question(s))` : ""}. Preview and save below.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const handleBuildPrompt = async () => {
    resetFeedback();
    setBusy("prompt");
    try {
      const { ok, data } = await post("/api/library/notes/ai-prompt", {
        source_material: sourceMaterial,
        title_hint: titleHint.trim() || undefined,
        category_hint: categoryHint.trim() || undefined,
        include_questions: includeQuestions,
        question_count: questionCount,
        question_types: questionTypes,
        difficulty: difficulty || undefined,
        language: noteLang,
        question_language: questionLang,
        prompt_language: promptLang,
      });
      if (!ok) {
        throw new Error(readApiError(data, zh ? "產生 Prompt 失敗" : "Failed to build prompt").message);
      }
      setPrompt((data as { prompt: string }).prompt);
      setPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const handleCopyPrompt = async () => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setSuccess(
        zh
          ? "已複製 Prompt，請貼到任一瀏覽器 LLM（ChatGPT、Claude、Gemini…），再將回答貼回下方解析。"
          : "Prompt copied. Paste it into any LLM, then paste the reply below to parse.",
      );
    } catch {
      setError(zh ? "無法存取剪貼簿，請手動選取文字複製" : "Clipboard unavailable; select and copy manually.");
    }
  };

  const handleParseReply = async () => {
    resetFeedback();
    setBusy("parse");
    try {
      const { ok, data } = await post("/api/library/notes/ai-parse", {
        text: reply,
        fallback_title: titleHint.trim() || undefined,
        fallback_category: categoryHint.trim() || undefined,
      });
      if (!ok) {
        const detail = readApiError(data, zh ? "解析失敗" : "Parsing failed");
        setIssues(detail.issues);
        setPreview(null);
        throw new Error(
          detail.issues.length
            ? zh
              ? "解析失敗，修正下面的問題後再試一次（可直接編輯貼上的內容）"
              : "Parsing failed. Fix the issues below (you can edit the pasted reply) and retry."
            : detail.message,
        );
      }
      const result = data as StructuredNoteDraft;
      setPreview(result);
      setPreviewTab("rendered");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const renderedPreviewHtml = useMemo(
    () => (preview ? renderMentorionMarkdown(preview.content || "") : ""),
    [preview],
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-1.5">
            {zh ? "標題提示（選填）" : "Title Hint (Optional)"}
          </label>
          <input
            type="text"
            value={titleHint}
            onChange={(e) => setTitleHint(e.target.value)}
            placeholder={zh ? "例如：Transformer Attention 機制" : "e.g. Transformer Attention"}
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-1.5">
            {zh ? "分類路徑提示（選填）" : "Category Path Hint (Optional)"}
          </label>
          <input
            type="text"
            value={categoryHint}
            onChange={(e) => setCategoryHint(e.target.value)}
            placeholder="AI / Deep Learning"
            className={inputClass}
          />
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
          <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
            {zh ? "原始素材 / 筆記草稿 / 主題說明" : "Source Material / Rough Notes / Topic"}
          </label>
          <span className="text-[11px] text-zinc-400">
            {zh
              ? "留空可直接貼到現有 LLM 對話尾端，整理整個對話或附件內容；使用 LLM API 則必填。"
              : "Leave blank to paste into an ongoing LLM chat; required for LLM API."}
          </span>
        </div>
        <textarea
          rows={6}
          value={sourceMaterial}
          onChange={(e) => setSourceMaterial(e.target.value)}
          placeholder={
            zh
              ? "貼上課堂筆記、文章段落、討論紀錄或條列大綱；若想在 ChatGPT / Gemini / Claude 對話尾端整理該對話或附件，此欄可留空直接產生 Prompt。"
              : "Paste lecture notes, article excerpts, or rough bullet points — or leave empty to generate a prompt for an ongoing LLM chat."
          }
          className={`${inputClass} font-mono text-[13px]`}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex items-center gap-2.5 text-xs font-semibold tracking-wide text-zinc-500">
          <span>{zh ? "筆記語言" : "Note language"}</span>
          <CustomSelect
            size="sm"
            className="min-w-[128px]"
            ariaLabel={zh ? "筆記語言" : "Note language"}
            value={noteLang}
            onChange={(val) => setNoteLang(val as MentorionLang)}
            options={MENTORION_LANGUAGES}
          />
        </div>

        <div
          className="flex items-center gap-2.5 text-xs font-semibold tracking-wide text-zinc-500"
          title={
            zh
              ? "只影響 Prompt 裡寫給 LLM 的說明文字，解析格式不變"
              : "Only affects prompt instruction text; output schema stays the same"
          }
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

      {/* Optional Questions Card */}
      <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/70 shadow-[0_1px_3px_rgba(15,23,42,0.03)] p-4 space-y-4">
        <label className="flex items-start justify-between gap-4 cursor-pointer">
          <div>
            <div className="text-sm font-semibold text-zinc-950">
              {zh ? "同時生成主動回想題目" : "Include active-recall questions"}
            </div>
            <div className="text-xs text-zinc-500 mt-0.5">
              {zh
                ? "勾選後會一併產生可解析入題庫的測驗題；未勾選則僅生成純筆記。"
                : "Generate structured quiz questions alongside the note, or leave off for a note-only output."}
            </div>
          </div>
          <input
            type="checkbox"
            checked={includeQuestions}
            onChange={(e) => setIncludeQuestions(e.target.checked)}
            className="mt-1 w-4 h-4 accent-zinc-900 rounded cursor-pointer shrink-0"
          />
        </label>

        {includeQuestions && (
          <div className="pt-3 border-t border-zinc-200/70 space-y-4">
            <div className="space-y-2">
              <span className="text-xs font-semibold tracking-wide text-zinc-500 block">
                {zh ? "題型（可多選）" : "Question types (multi-select)"}
              </span>
              <div className="flex flex-wrap gap-2">
                {QUESTION_TYPE_META.map((t) => {
                  const active = questionTypes.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setQuestionTypes((cur) =>
                          active ? (cur.length > 1 ? cur.filter((x) => x !== t.id) : cur) : [...cur, t.id],
                        )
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

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <label className="flex items-center gap-3 text-xs font-semibold tracking-wide text-zinc-500">
                {zh ? "題數" : "Count"}
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={questionCount}
                  onChange={(e) =>
                    setQuestionCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))
                  }
                  className="w-20 px-3 py-1.5 rounded-xl border border-zinc-200/90 bg-white text-sm font-mono text-zinc-900 focus:border-zinc-400 focus:outline-none shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                />
              </label>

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

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold tracking-wide text-zinc-500 mr-1">
                  {zh ? "難度" : "Difficulty"}
                </span>
                {DIFFICULTIES.map((d) => {
                  const active = difficulty === d.value;
                  return (
                    <button
                      key={String(d.value)}
                      type="button"
                      onClick={() => setDifficulty(d.value)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                        active
                          ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                          : "bg-white text-zinc-600 border-zinc-200/80 hover:border-zinc-300 hover:bg-zinc-50"
                      }`}
                    >
                      {zh ? d.zh : d.en}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={!llmAvailable || !sourceMaterial.trim() || busy !== ""}
          onClick={() => void handleGenerateWithApi()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer shadow-xs transition-all"
        >
          {busy === "api" ? (
            <Loader2 size={13} className="animate-spin" />
          ) : llmAvailable ? (
            <Sparkles size={13} />
          ) : (
            <Lock size={12} />
          )}
          <span>{zh ? "用 LLM API 直接整理" : "Structure with LLM API"}</span>
        </button>

        <button
          type="button"
          disabled={busy !== ""}
          onClick={() => void handleBuildPrompt()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-40 text-zinc-900 text-xs font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all"
        >
          {busy === "prompt" ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          <span>{zh ? "產生 Prompt（貼到任何 LLM）" : "Build prompt for any LLM"}</span>
        </button>

        <button
          type="button"
          onClick={onCancel}
          className="ml-auto px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-white hover:bg-zinc-50 text-zinc-600 text-xs font-medium cursor-pointer"
        >
          {zh ? "取消" : "Cancel"}
        </button>
      </div>

      {!llmAvailable && (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Lock size={11} className="shrink-0" />
          {zh
            ? "未偵測到任何 LLM API Key，「用 LLM API 直接整理」已鎖住；可在設定加入 Key，或改用「產生 Prompt」貼到任意瀏覽器 LLM。"
            : "No LLM API key detected, so direct LLM API structuring is locked. Add a key in Settings or use Build Prompt with any external LLM."}
        </p>
      )}

      {/* Prompt Bridge Step 1 & Step 2 */}
      {prompt !== null && (
        <div className="space-y-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-wide text-zinc-600">
                {zh ? "1. 複製 Prompt，貼到任何 LLM" : "1. Copy the prompt into any LLM"}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 text-xs font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <ClipboardCopy size={12} />
                {zh ? "複製" : "Copy"}
              </button>
            </div>
            <textarea
              readOnly
              rows={6}
              value={prompt}
              aria-label={zh ? "結構化筆記 Prompt" : "Note structuring prompt"}
              onFocus={(e) => e.currentTarget.select()}
              className={`${inputClass} bg-white font-mono text-xs`}
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-semibold tracking-wide text-zinc-600 block">
              {zh
                ? "2. 把 LLM 的完整回答貼回來（含 Frontmatter、Markdown 與可選題目區塊）"
                : "2. Paste the LLM reply back (YAML frontmatter, Markdown, and optional questions block)"}
            </span>
            <textarea
              rows={7}
              value={reply}
              aria-label={zh ? "LLM 整理結果" : "LLM reply"}
              onChange={(e) => {
                setReply(e.target.value);
                setPreview(null);
              }}
              placeholder={'````markdown\n---\ntitle: "..."\ncategory: "..."\n---\n\n# ...\n````'}
              className={`${inputClass} bg-white font-mono text-xs`}
            />
          </div>

          <button
            type="button"
            disabled={!reply.trim() || busy !== ""}
            onClick={() => void handleParseReply()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer shadow-xs"
          >
            {busy === "parse" && <Loader2 size={13} className="animate-spin" />}
            <span>{zh ? "解析並預覽" : "Parse & Preview"}</span>
          </button>
        </div>
      )}

      {/* Validation Issues */}
      {issues.length > 0 && (
        <ul className="space-y-1 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {issues.map((issue, i) => (
            <li key={i}>
              <span className="font-mono font-semibold">
                {issue.index ? (zh ? `第 ${issue.index} 題` : `Q${issue.index}`) : zh ? "筆記" : "Note"}
                {issue.field ? ` · ${issue.field}` : ""}
              </span>{" "}
              {issue.message}
            </li>
          ))}
        </ul>
      )}

      {error && <p className="text-xs text-rose-600">{error}</p>}
      {success && <p className="text-xs text-emerald-700">{success}</p>}

      {/* Unified Preview Card */}
      {preview && (
        <div className="mentorion-view-enter rounded-2xl border border-zinc-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-zinc-200/70 bg-zinc-50/50">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-zinc-200/70 text-zinc-800 text-[11px] font-medium">
                  {preview.category}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-zinc-900 text-white text-[11px] font-medium">
                  {preview.questions.length > 0
                    ? zh
                      ? `含 ${preview.questions.length} 題測驗題`
                      : `${preview.questions.length} question(s)`
                    : zh
                      ? "純筆記（不含題目）"
                      : "Note only"}
                </span>
              </div>
              <h3 className="text-lg font-bold font-display text-zinc-950 truncate">{preview.title}</h3>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100/90 border border-zinc-200/60 shrink-0">
              <button
                type="button"
                onClick={() => setPreviewTab("rendered")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                  previewTab === "rendered"
                    ? "bg-white text-zinc-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <Eye size={12} />
                <span>{zh ? "閱讀預覽" : "Rendered"}</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab("raw")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                  previewTab === "raw"
                    ? "bg-white text-zinc-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <FileCode2 size={12} />
                <span>{zh ? "Markdown 原文" : "Raw Markdown"}</span>
              </button>
            </div>
          </div>

          {preview.warnings && preview.warnings.length > 0 && (
            <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200/70 text-xs text-amber-800">
              {preview.warnings.join(" · ")}
            </div>
          )}

          <div className="p-5 max-h-[420px] overflow-y-auto">
            {previewTab === "rendered" ? (
              <div
                className="editorial-prose"
                dangerouslySetInnerHTML={{ __html: renderedPreviewHtml }}
              />
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono text-xs text-zinc-800 leading-relaxed">
                {preview.content}
              </pre>
            )}
          </div>

          {preview.questions.length > 0 && (
            <div className="px-5 py-4 border-t border-zinc-200 bg-zinc-50/40 space-y-3">
              <div className="text-xs font-semibold tracking-wide text-zinc-500">
                {zh ? `解析出的測驗題（${preview.questions.length} 題）` : `Parsed Questions (${preview.questions.length})`}
              </div>
              <ol className="space-y-2">
                {preview.questions.map((q, idx) => {
                  const multiAnswers = Array.isArray(q.answers) ? q.answers : [];
                  return (
                    <li
                      key={idx}
                      className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                        <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-700">
                          {typeLabel(q.type)}
                        </span>
                        {q.difficulty ? <span className="font-mono">{q.difficulty}★</span> : null}
                      </div>
                      <p className="text-zinc-900">{q.prompt}</p>
                      {q.options && (
                        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-600">
                          {q.options.map((opt) => {
                            const isCorrect =
                              q.type === "multi_select"
                                ? multiAnswers.includes(opt)
                                : String(q.answer) === opt;
                            return (
                              <li
                                key={opt}
                                className={isCorrect ? "font-semibold text-emerald-700" : ""}
                              >
                                {isCorrect && <Check size={11} className="inline mr-0.5" />}
                                {opt}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {q.blanks && (
                        <p className="text-xs text-emerald-700">
                          {zh ? "答案：" : "Answers: "}
                          {q.blanks.join(" / ")}
                        </p>
                      )}
                      {!q.options && !q.blanks && q.answer !== undefined && q.answer !== null && (
                        <p className="text-xs text-emerald-700">
                          {zh ? "答案：" : "Answer: "}
                          {String(q.answer)}
                        </p>
                      )}
                      {q.reference_points && q.reference_points.length > 0 && (
                        <p className="text-xs text-zinc-600">
                          {zh ? "參考要點：" : "Reference points: "}
                          {q.reference_points.join(" · ")}
                        </p>
                      )}
                      {q.explanation && <p className="text-xs text-zinc-500">{q.explanation}</p>}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 px-5 py-4 border-t border-zinc-200/70 bg-zinc-50/50">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-xl border border-zinc-200/90 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
            >
              {zh ? "取消" : "Cancel"}
            </button>
            <button
              type="button"
              onClick={() => onLoadIntoEditor(preview)}
              className="px-4 py-2 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 text-zinc-900 text-xs font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              {zh ? "帶入編輯器微調" : "Load into Editor"}
            </button>
            <button
              type="button"
              disabled={savingNote}
              onClick={() => void onSaveDirect(preview)}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer shadow-xs"
            >
              {savingNote ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>
                {preview.questions.length > 0
                  ? zh
                    ? `直接存入筆記庫（含 ${preview.questions.length} 題）`
                    : `Save to Library (+${preview.questions.length} Qs)`
                  : zh
                    ? "直接存入筆記庫"
                    : "Save to Library"}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
