import { useMemo, useState } from "react";
import { MathText } from "./MathText";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Eye,
  FileCode2,
  Loader2,
  Lock,
  Sparkles,
  Wand2,
} from "lucide-react";
import type { QuizQuestion } from "../types";
import { MENTORION_LANGUAGES, type MentorionLang } from "../i18n";
import { renderMentorionMarkdown } from "../utils/markdown";
import { readApiError, type ParseIssue } from "../utils/apiError";
import {
  DIFFICULTY_STARS,
  getQuestionTypeLabel,
  parseDigitCount,
  QUESTION_TYPE_META,
  toggleDifficultyStar,
  type DifficultyStar,
} from "../utils/questionMeta";
import { CustomSelect } from "./CustomSelect";
import { CategoryCombobox, type CategoryOption } from "./CategoryCombobox";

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
  existingCategories?: CategoryOption[];
  initialTitleHint?: string;
  initialCategoryHint?: string;
  savingNote: boolean;
  onSaveDirect: (draft: StructuredNoteDraft) => Promise<void>;
  onLoadIntoEditor: (draft: StructuredNoteDraft) => void;
  onCancel: () => void;
}

const inputClass =
  "w-full px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 focus:bg-white focus:border-zinc-400 focus:outline-none text-sm leading-relaxed";

export function AiNoteComposerPanel({
  lang,
  llmAvailable,
  existingCategories = [],
  initialTitleHint = "",
  initialCategoryHint = "",
  savingNote,
  onSaveDirect,
  onLoadIntoEditor,
  onCancel,
}: AiNoteComposerPanelProps) {
  const zh = lang === "zh-Hant";
  const [workflowMode, setWorkflowMode] = useState<"prompt" | "api">(
    llmAvailable ? "api" : "prompt",
  );
  const [attachSourceInPrompt, setAttachSourceInPrompt] = useState(false);

  const [titleHint, setTitleHint] = useState(initialTitleHint);
  const [categoryHint, setCategoryHint] = useState(initialCategoryHint);
  const [customInstructions, setCustomInstructions] = useState("");
  const [sourceMaterial, setSourceMaterial] = useState("");
  const [noteLang, setNoteLang] = useState<MentorionLang>(lang);
  const [promptLang, setPromptLang] = useState<MentorionLang>(lang);

  const [includeQuestions, setIncludeQuestions] = useState(true);
  const [questionLang, setQuestionLang] = useState<MentorionLang>(lang);
  const [questionTypes, setQuestionTypes] = useState<AiQuestionType[]>(["mcq", "short_answer"]);
  const [questionCountInput, setQuestionCountInput] = useState("5");
  const [difficulties, setDifficulties] = useState<DifficultyStar[]>([]);

  const [busy, setBusy] = useState<"" | "api" | "prompt" | "parse">("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [generatedFingerprint, setGeneratedFingerprint] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [preview, setPreview] = useState<StructuredNoteDraft | null>(null);
  const [previewTab, setPreviewTab] = useState<"rendered" | "raw">("rendered");
  const [issues, setIssues] = useState<ParseIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const maxQuestionCount = workflowMode === "prompt" ? 100 : 50;
  const quickCounts = workflowMode === "prompt" ? [3, 5, 10, 15, 20] : [3, 5, 10, 20];
  const parsedQuestionCount = parseDigitCount(questionCountInput, 1, maxQuestionCount, 1);

  const promptFingerprint = useMemo(
    () =>
      JSON.stringify([
        workflowMode,
        titleHint.trim(),
        categoryHint.trim(),
        customInstructions.trim(),
        noteLang,
        promptLang,
        includeQuestions,
        questionTypes,
        parsedQuestionCount,
        questionLang,
        difficulties,
        attachSourceInPrompt,
        attachSourceInPrompt ? sourceMaterial.trim() : "",
      ]),
    [
      workflowMode,
      titleHint,
      categoryHint,
      customInstructions,
      noteLang,
      promptLang,
      includeQuestions,
      questionTypes,
      parsedQuestionCount,
      questionLang,
      difficulties,
      attachSourceInPrompt,
      sourceMaterial,
    ],
  );
  const isPromptStale =
    prompt !== null && generatedFingerprint !== null && generatedFingerprint !== promptFingerprint;

  const typeLabel = (id: string) => getQuestionTypeLabel(id, lang);

  const resetFeedback = () => {
    setError(null);
    setSuccess(null);
    setIssues([]);
  };

  const switchWorkflowMode = (nextMode: "prompt" | "api") => {
    setWorkflowMode(nextMode);
    if (nextMode === "api") {
      setQuestionCountInput((cur) => String(Math.min(50, Math.max(1, Number.parseInt(cur, 10) || 5))));
    }
    resetFeedback();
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
      const clampedCount = parseDigitCount(questionCountInput, 1, 50, 1);
      setQuestionCountInput(String(clampedCount));
      const { ok, data } = await post("/api/library/notes/ai-generate", {
        source_material: sourceMaterial,
        title_hint: titleHint.trim() || undefined,
        category_hint: categoryHint.trim() || undefined,
        custom_instructions: customInstructions.trim() || undefined,
        include_questions: includeQuestions,
        question_count: clampedCount,
        question_types: questionTypes,
        difficulties,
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
        source_material: attachSourceInPrompt ? sourceMaterial : "",
        title_hint: titleHint.trim() || undefined,
        category_hint: categoryHint.trim() || undefined,
        custom_instructions: customInstructions.trim() || undefined,
        include_questions: includeQuestions,
        question_count: parsedQuestionCount,
        question_types: questionTypes,
        difficulties,
        language: noteLang,
        question_language: questionLang,
        prompt_language: promptLang,
      });
      if (!ok) {
        throw new Error(readApiError(data, zh ? "產生 Prompt 失敗" : "Failed to build prompt").message);
      }
      setPrompt((data as { prompt: string }).prompt);
      setGeneratedFingerprint(promptFingerprint);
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
      {/* Workflow Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={zh ? "整理方式" : "Structuring mode"}
          className="inline-flex flex-wrap items-center p-1 rounded-xl bg-zinc-100/90 border border-zinc-200/70 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workflowMode === "prompt"}
            onClick={() => switchWorkflowMode("prompt")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
              workflowMode === "prompt"
                ? "bg-white text-zinc-950 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            <Wand2 size={13} />
            <span>{zh ? "外部 LLM（Prompt 橋接）" : "External LLM (Prompt Bridge)"}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={workflowMode === "api"}
            onClick={() => switchWorkflowMode("api")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
              workflowMode === "api"
                ? "bg-white text-zinc-950 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            {llmAvailable ? <Sparkles size={13} /> : <Lock size={12} />}
            <span>{zh ? "LLM API 直接整理" : "Direct LLM API"}</span>
          </button>
        </div>

        <span className="text-[11px] text-zinc-400">
          {workflowMode === "prompt"
            ? zh
              ? "自訂整理格式與題目選項 → 產生 Prompt → 只需貼回 LLM 回答一次"
              : "Configure format & quiz options → generate prompt → paste LLM reply once"
            : zh
              ? "只需貼上原始素材一次，由後端 LLM API 直接產生筆記"
              : "Paste source material once → backend LLM API structures it"}
        </span>
      </div>

      {/* Shared Hints: Title & Category + Optional Extra Instructions */}
      <div className="space-y-4">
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
            <CategoryCombobox
              allowEmpty
              value={categoryHint}
              onChange={setCategoryHint}
              categories={existingCategories}
              lang={lang}
              placeholder="AI / Deep Learning"
              ariaLabel={zh ? "分類路徑提示（選填）" : "Category Path Hint (Optional)"}
              inputClassName={inputClass}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-1.5">
            {zh ? "額外整理要求（選填）" : "Additional Instructions (Optional)"}
          </label>
          <input
            type="text"
            value={customInstructions}
            onChange={(e) => setCustomInstructions(e.target.value)}
            placeholder={
              zh
                ? "例如：重點補充優缺點比較表、多舉一個實際工程反例、保留所有數學證明步驟"
                : "e.g. Add a comparison table, include a concrete engineering counterexample, keep full derivations"
            }
            className={inputClass}
          />
        </div>
      </div>

      {/* API Mode Single Paste Box: Source Material */}
      {workflowMode === "api" && (
        <div className="space-y-3">
          {!llmAvailable && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 px-4 py-2.5 text-xs text-zinc-600">
              <span className="inline-flex items-center gap-1.5">
                <Lock size={12} className="shrink-0 text-zinc-500" />
                {zh
                  ? "未偵測到任何 LLM API Key；可在右上角設定加入 Key，或改用「外部 LLM（Prompt 橋接）」。"
                  : "No LLM API key detected. Add one in Settings or switch to External LLM (Prompt Bridge)."}
              </span>
              <button
                type="button"
                onClick={() => switchWorkflowMode("prompt")}
                className="text-xs font-semibold text-zinc-950 underline underline-offset-4 cursor-pointer shrink-0"
              >
                {zh ? "切換到 Prompt 橋接 →" : "Switch to Prompt Bridge →"}
              </button>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-1.5">
              {zh ? "原始素材 / 筆記草稿 / 主題說明" : "Source Material / Rough Notes / Topic"}
            </label>
            <textarea
              rows={7}
              value={sourceMaterial}
              onChange={(e) => setSourceMaterial(e.target.value)}
              placeholder={
                zh
                  ? "貼上課堂筆記、文章段落、討論紀錄或條列大綱，由 LLM API 直接整理為結構化筆記。"
                  : "Paste lecture notes, article excerpts, or rough bullet points to structure directly via LLM API."
              }
              className={`${inputClass} font-mono text-[13px]`}
            />
          </div>
        </div>
      )}

      {/* Language Row (Prompt instruction language only shown in Prompt Bridge mode) */}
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

        {workflowMode === "prompt" && (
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
        )}
      </div>

      {/* Explicit Output Content & Quiz Options Card */}
      <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/70 shadow-[0_1px_3px_rgba(15,23,42,0.03)] p-4 space-y-4">
        <label className="flex items-start justify-between gap-4 cursor-pointer select-none">
          <div>
            <div className="text-sm font-semibold text-zinc-950">
              {zh ? "同時生成主動回想題目" : "Include active-recall questions"}
            </div>
            <div className="text-xs text-zinc-500 mt-0.5">
              {includeQuestions
                ? zh
                  ? "勾選後會一併產生可解析入題庫的主動回想題目；取消勾選則僅整理純筆記。"
                  : "Generate structured quiz questions alongside the note; uncheck for note-only output."
                : zh
                  ? "目前僅整理純筆記；勾選即可自訂題目類型、題數與難度。"
                  : "Note-only output; check to customize question types, count, and difficulty."}
            </div>
          </div>
          <span className="relative mt-0.5 inline-flex items-center justify-center shrink-0">
            <input
              type="checkbox"
              checked={includeQuestions}
              onChange={(e) => setIncludeQuestions(e.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-zinc-950/30 ${
                includeQuestions
                  ? "bg-zinc-950 border-zinc-950 text-white"
                  : "bg-white border-zinc-300 text-transparent hover:border-zinc-500"
              }`}
            >
              <Check size={13} strokeWidth={2.5} />
            </span>
          </span>
        </label>

        {includeQuestions && (
          <div className="pt-3 border-t border-zinc-200/70 space-y-4">
            <div className="space-y-2">
              <span className="text-xs font-semibold tracking-wide text-zinc-500 block">
                {zh ? "題目類型（可多選）" : "Question types (multi-select)"}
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

            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wide text-zinc-500">
                <span>{zh ? "題數" : "Count"}</span>
                <div className="inline-flex items-center gap-1">
                  {quickCounts.map((c) => {
                    const active = questionCountInput === String(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setQuestionCountInput(String(c))}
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
                  aria-label={zh ? "自訂題數" : "Custom question count"}
                  value={questionCountInput}
                  onChange={(e) => setQuestionCountInput(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={() => setQuestionCountInput(String(parsedQuestionCount))}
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

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold tracking-wide text-zinc-500 mr-1">
                  {zh ? "難度" : "Difficulty"}
                </span>
                <button
                  type="button"
                  aria-pressed={difficulties.length === 0}
                  onClick={() => setDifficulties([])}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                    difficulties.length === 0
                      ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                      : "bg-white text-zinc-600 border-zinc-200/80 hover:border-zinc-300 hover:bg-zinc-50"
                  }`}
                >
                  {zh ? "不限" : "Any"}
                </button>
                {DIFFICULTY_STARS.map((star) => {
                  const active = difficulties.includes(star);
                  return (
                    <button
                      key={star}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDifficulties((cur) => toggleDifficultyStar(cur, star))}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                        active
                          ? "bg-zinc-900 text-white border-zinc-900 shadow-xs"
                          : "bg-white text-zinc-600 border-zinc-200/80 hover:border-zinc-300 hover:bg-zinc-50"
                      }`}
                    >
                      {star}★
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Prompt Mode Flow: Step 1 (Optional Bundle + Build Prompt) & Step 2 (Single Paste Reply Box) */}
      {workflowMode === "prompt" ? (
        <div className="space-y-4">
          <div className="space-y-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold tracking-wide text-zinc-700">
                  {zh ? "步驟 1 · 產生並複製整理 Prompt" : "Step 1 · Generate & Copy Prompt"}
                </span>
                {isPromptStale && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-200 text-[11px] font-medium text-amber-800">
                    {zh ? "設定已變更，請重新產生 Prompt" : "Options changed — regenerate prompt"}
                  </span>
                )}
              </div>
              <button
                type="button"
                aria-expanded={attachSourceInPrompt}
                onClick={() => setAttachSourceInPrompt((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-medium transition-colors cursor-pointer ${
                  attachSourceInPrompt || sourceMaterial.trim()
                    ? "border-zinc-300 bg-white text-zinc-900 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                    : "border-zinc-200/80 bg-white/80 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900"
                }`}
              >
                {attachSourceInPrompt ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>
                  {zh
                    ? "+ 夾帶原始素材進 Prompt（選填）"
                    : "+ Bundle source material into Prompt (Optional)"}
                </span>
                {sourceMaterial.trim() && (
                  <span className="ml-0.5 px-1.5 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-mono">
                    {zh ? `已夾帶 ${sourceMaterial.trim().length} 字` : `${sourceMaterial.trim().length} chars`}
                  </span>
                )}
              </button>
            </div>

            {attachSourceInPrompt && (
              <div className="space-y-1.5 rounded-xl border border-zinc-200/80 bg-white/80 p-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold tracking-wide text-zinc-500">
                    {zh
                      ? "原始素材 / 筆記草稿 / 主題說明（會直接打包進產生的 Prompt）"
                      : "Source Material / Rough Notes / Topic (bundled directly into generated prompt)"}
                  </label>
                  {sourceMaterial.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSourceMaterial("")}
                      className="text-[11px] font-medium text-zinc-400 hover:text-zinc-800 cursor-pointer"
                    >
                      {zh ? "清空" : "Clear"}
                    </button>
                  )}
                </div>
                <textarea
                  rows={6}
                  value={sourceMaterial}
                  onChange={(e) => setSourceMaterial(e.target.value)}
                  placeholder={
                    zh
                      ? "若要在全新的 LLM 對話裡整理一段草稿、筆記或文章，可貼在這裡，按「產生 Prompt」就會打包在一起；若直接貼到現有對話尾端整理對話紀錄，保留收合即可。"
                      : "Paste lecture notes, excerpts, or drafts here to bundle them into the prompt for a fresh LLM chat; leave empty to summarize an existing chat."
                  }
                  className={`${inputClass} bg-white font-mono text-xs`}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy !== ""}
                onClick={() => void handleBuildPrompt()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer shadow-xs transition-all"
              >
                {busy === "prompt" ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
                <span>
                  {isPromptStale
                    ? zh
                      ? "重新產生 Prompt"
                      : "Regenerate Prompt"
                    : zh
                      ? "產生 Prompt"
                      : "Generate Prompt"}
                </span>
              </button>

              {prompt !== null && (
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-white hover:border-zinc-300 hover:bg-zinc-50 text-zinc-900 text-xs font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all"
                >
                  <ClipboardCopy size={13} />
                  <span>{zh ? "複製 Prompt" : "Copy Prompt"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onCancel}
                className="ml-auto px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-white hover:bg-zinc-50 text-zinc-600 text-xs font-medium cursor-pointer"
              >
                {zh ? "取消" : "Cancel"}
              </button>
            </div>

            {prompt !== null && (
              <textarea
                readOnly
                rows={6}
                value={prompt}
                aria-label={zh ? "結構化筆記 Prompt" : "Note structuring prompt"}
                onFocus={(e) => e.currentTarget.select()}
                className={`${inputClass} bg-white font-mono text-xs`}
              />
            )}
          </div>

          <div className="space-y-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-4">
            <span className="text-xs font-semibold tracking-wide text-zinc-700 block">
              {zh
                ? "步驟 2 · 把外部 LLM 的完整回答貼在這裡（只需貼這一次）"
                : "Step 2 · Paste the external LLM reply below (only paste box needed)"}
            </span>
            <textarea
              rows={8}
              value={reply}
              aria-label={zh ? "LLM 整理結果" : "LLM reply"}
              onChange={(e) => {
                setReply(e.target.value);
                setPreview(null);
              }}
              placeholder={'````markdown\n---\ntitle: "..."\ncategory: "..."\n---\n\n# ...\n````'}
              className={`${inputClass} bg-white font-mono text-xs`}
            />
            <button
              type="button"
              disabled={!reply.trim() || busy !== ""}
              onClick={() => void handleParseReply()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer shadow-xs"
            >
              {busy === "parse" && <Loader2 size={13} className="animate-spin" />}
              <span>{zh ? "解析並預覽" : "Parse & Preview"}</span>
            </button>
          </div>
        </div>
      ) : (
        /* API Mode Action Bar */
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!llmAvailable || !sourceMaterial.trim() || busy !== ""}
            onClick={() => void handleGenerateWithApi()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer shadow-xs transition-all"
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
            onClick={onCancel}
            className="ml-auto px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-white hover:bg-zinc-50 text-zinc-600 text-xs font-medium cursor-pointer"
          >
            {zh ? "取消" : "Cancel"}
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
              <ol className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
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
                      <p className="text-zinc-900"><MathText text={q.prompt} /></p>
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
                                <MathText text={opt} />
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
                      {q.explanation && <p className="text-xs text-zinc-500"><MathText text={q.explanation} /></p>}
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
