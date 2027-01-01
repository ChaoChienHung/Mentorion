import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Plus, Scissors, Sparkles, Trash2, X } from "lucide-react";
import { useToast } from "../context/toastContext";
import { AiQuestionPanel } from "./AiQuestionPanel";
import { TagPicker } from "./TagPicker";
import { tagText } from "../utils/tags";
import { QuestionNoteContext, questionNoteId } from "../utils/questionNote";
import { MathText } from "./MathText";
import { QuestionContentViewer } from "./QuestionContentViewer";
import { ModalShell } from "./ModalShell";
import type { Note, QuizQuestion } from "../types";
import type { MentorionLang } from "../i18n";
import { QUESTION_TYPE_META } from "../utils/questionMeta";
import { formatVariables, fromTemplate, parseVariables, toTemplate } from "../utils/questionVariables";

type ComposerQuestionType = QuizQuestion["type"];

interface ManualQuestionComposerProps {
  note?: Note | null;
  lang?: MentorionLang;
  defaultTags?: string[];
  editingQuestion?: QuizQuestion | null;
  embedded?: boolean;
  onCreated: () => void;
  onSaved?: (question: QuizQuestion) => void;
  onClose: () => void;
}

function reconstructFibText(prompt: string, blanks?: string[]): string {
  if (!blanks || blanks.length === 0) return prompt;
  let i = 0;
  return prompt.replace(/_{3,}/g, (match) => {
    if (i < blanks.length) {
      const val = blanks[i];
      i += 1;
      return `{{${val}}}`;
    }
    return match;
  });
}

function normalizeComposerType(type?: QuizQuestion["type"]): ComposerQuestionType {
  if (
    type === "mcq" ||
    type === "multi_select" ||
    type === "fill_in_blank" ||
    type === "true_false" ||
    type === "short_answer" ||
    type === "open" ||
    type === "short_essay" ||
    type === "essay"
  ) {
    return type;
  }
  return "mcq";
}

function normalizeDifficultyValue(diff?: number | null): "" | 1 | 2 | 3 | 4 | 5 {
  if (diff === 1 || diff === 2 || diff === 3 || diff === 4 || diff === 5) return diff;
  return "";
}


// Options are not fixed at four; this only keeps the manual editor usable.
const MAX_OPTIONS = 12;
// `{{answer}}` marks a blank; a blank's answer may itself hold `{=formula}` (parameterized questions).
const FIB_BLANK_RE = /\{\{((?:[^{}]|\{=[^{}]*\})+)\}\}/g;
const VARIABLE_TYPES: ComposerQuestionType[] = ["mcq", "multi_select", "short_answer", "fill_in_blank"];

export function ManualQuestionComposer({
  note,
  lang = "zh-Hant",
  defaultTags,
  editingQuestion = null,
  embedded = false,
  onCreated,
  onSaved,
  onClose,
}: ManualQuestionComposerProps) {
  const zh = lang === "zh-Hant";
  const isStandalone = !note;
  const isEditing = Boolean(editingQuestion?.id);
  const { showToast } = useToast();
  const [tags, setTags] = useState<string[]>(() => editingQuestion?.tags ?? defaultTags ?? []);
  // The question bank edits linked questions without passing a note; their tags are the note's.
  const followsNoteTags = Boolean(editingQuestion?.note_ids?.length);
  const [qType, setQType] = useState<ComposerQuestionType>(() =>
    normalizeComposerType(editingQuestion?.type),
  );
  const [difficulty, setDifficulty] = useState<"" | 1 | 2 | 3 | 4 | 5>(() =>
    normalizeDifficultyValue(editingQuestion?.difficulty),
  );
  const [prompt, setPrompt] = useState(() =>
    editingQuestion && editingQuestion.type !== "fill_in_blank"
      ? editingQuestion.prompt || ""
      : "",
  );
  const [explanation, setExplanation] = useState(() => editingQuestion?.explanation || "");
  const [variablesText, setVariablesText] = useState(() => formatVariables(editingQuestion?.variables));

  // MCQ state (2 to 6 dynamic options + selected correct index)
  const [mcqOptions, setMcqOptions] = useState<string[]>(() => {
    if ((editingQuestion?.type === "mcq" || editingQuestion?.type === "multi_select") && editingQuestion.options?.length) {
      const opts = [...editingQuestion.options];
      while (opts.length < 2) opts.push("");
      return opts.slice(0, MAX_OPTIONS);
    }
    return ["", "", "", ""];
  });
  // multi_select: indexes of every correct option
  const [multiCorrect, setMultiCorrect] = useState<number[]>(() =>
    editingQuestion?.type === "multi_select" && editingQuestion.options?.length
      ? (editingQuestion.answers || [])
          .map((a) => editingQuestion.options!.indexOf(a))
          .filter((i) => i >= 0)
      : [],
  );
  const [mcqCorrectIdx, setMcqCorrectIdx] = useState<number>(() => {
    if (editingQuestion?.type === "mcq" && editingQuestion.options?.length) {
      const idx = editingQuestion.options.indexOf(String(editingQuestion.answer ?? ""));
      return idx >= 0 ? idx : 0;
    }
    return 0;
  });

  // Fill-in-the-blank state: supports selecting text to wrap as {{answer}} or typing {{answer}} directly
  const [fibRawText, setFibRawText] = useState(() =>
    editingQuestion?.type === "fill_in_blank"
      ? reconstructFibText(editingQuestion.prompt || "", editingQuestion.blanks)
      : "",
  );
  const fibTextareaRef = useRef<HTMLTextAreaElement>(null);

  // True/False state
  const [tfAnswer, setTfAnswer] = useState<boolean>(() =>
    editingQuestion?.type === "true_false"
      ? editingQuestion.answer === true || editingQuestion.answer === "true"
      : true,
  );

  // Short answer / Essay state
  const [shortAnswer, setShortAnswer] = useState(() =>
    editingQuestion?.type === "short_answer" ? String(editingQuestion.answer ?? "") : "",
  );
  const [referencePointsText, setReferencePointsText] = useState(() => {
    if (!editingQuestion) return "";
    const pts =
      editingQuestion.reference_points && editingQuestion.reference_points.length > 0
        ? editingQuestion.reference_points
        : editingQuestion.rubric || [];
    return pts.join("\n");
  });

  const [saving, setSaving] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [llmAvailable, setLlmAvailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setSuccessMsg(null);
    if (!editingQuestion) {
      setQType("mcq");
      setDifficulty("");
      setPrompt("");
      setExplanation("");
      setMcqOptions(["", "", "", ""]);
      setMcqCorrectIdx(0);
      setMultiCorrect([]);
      setFibRawText("");
      setTfAnswer(true);
      setShortAnswer("");
      setReferencePointsText("");
      setVariablesText("");
      return;
    }
    setVariablesText(formatVariables(editingQuestion.variables));
    setQType(normalizeComposerType(editingQuestion.type));
    setDifficulty(normalizeDifficultyValue(editingQuestion.difficulty));
    setPrompt(editingQuestion.type !== "fill_in_blank" ? editingQuestion.prompt || "" : "");
    setExplanation(editingQuestion.explanation || "");
    if ((editingQuestion.type === "mcq" || editingQuestion.type === "multi_select") && editingQuestion.options?.length) {
      const opts = [...editingQuestion.options];
      while (opts.length < 2) opts.push("");
      setMcqOptions(opts.slice(0, MAX_OPTIONS));
      const idx = editingQuestion.options.indexOf(String(editingQuestion.answer ?? ""));
      setMcqCorrectIdx(idx >= 0 ? idx : 0);
      setMultiCorrect(
        editingQuestion.type === "multi_select"
          ? (editingQuestion.answers || []).map((a) => editingQuestion.options!.indexOf(a)).filter((i) => i >= 0)
          : [],
      );
    } else {
      setMcqOptions(["", "", "", ""]);
      setMcqCorrectIdx(0);
      setMultiCorrect([]);
    }
    setFibRawText(
      editingQuestion.type === "fill_in_blank"
        ? reconstructFibText(fromTemplate(editingQuestion.prompt || ""), editingQuestion.blanks?.map(fromTemplate))
        : "",
    );
    setTfAnswer(editingQuestion.answer === true || editingQuestion.answer === "true");
    setShortAnswer(
      editingQuestion.type === "short_answer" ? String(editingQuestion.answer ?? "") : "",
    );
    const pts =
      editingQuestion.reference_points && editingQuestion.reference_points.length > 0
        ? editingQuestion.reference_points
        : editingQuestion.rubric || [];
    setReferencePointsText(pts.join("\n"));
  }, [editingQuestion]);

  useEffect(() => {
    let active = true;
    fetch("/api/llm/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setLlmAvailable(Boolean(data.available));
      })
      .catch(() => {
        if (active) setLlmAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (embedded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [embedded, onClose]);

  // Parse {{answer}} markers from fibRawText into prompt (with ___) and ordered blanks[]
  const fibParsed = useMemo(() => {
    const blanks: string[] = [];
    const displayPrompt = fibRawText.replace(FIB_BLANK_RE, (_full, inner: string) => {
      const cleaned = inner.trim();
      if (!cleaned) return "";
      blanks.push(cleaned);
      return "___";
    });
    return { displayPrompt, blanks };
  }, [fibRawText]);

  const handleBlankSelection = () => {
    const el = fibTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) {
      setError(
        zh
          ? "請先在句子中反白選取要挖空的文字片段。"
          : "Highlight the phrase you want to blank out first.",
      );
      return;
    }
    const selected = fibRawText.slice(start, end);
    if (selected.includes("{{") || selected.includes("}}")) return;
    setError(null);
    const updated =
      fibRawText.slice(0, start) + `{{${selected.trim()}}}` + fibRawText.slice(end);
    setFibRawText(updated);
  };

  const handleRestoreBlank = (blankIdx: number) => {
    let current = 0;
    const updated = fibRawText.replace(FIB_BLANK_RE, (full, inner: string) => {
      if (current === blankIdx) {
        current += 1;
        return inner;
      }
      current += 1;
      return full;
    });
    setFibRawText(updated);
  };

  const handleAddMcqOption = () => {
    if (mcqOptions.length >= MAX_OPTIONS) return;
    setMcqOptions((prev) => [...prev, ""]);
  };

  const handleRemoveMcqOption = (idx: number) => {
    if (mcqOptions.length <= 2) return;
    setMcqOptions((prev) => prev.filter((_, i) => i !== idx));
    if (mcqCorrectIdx === idx) setMcqCorrectIdx(0);
    else if (mcqCorrectIdx > idx) setMcqCorrectIdx((c) => c - 1);
    setMultiCorrect((prev) => prev.filter((i) => i !== idx).map((i) => (i > idx ? i - 1 : i)));
  };

  const options = mcqOptions.map((o) => o.trim());
  const points = referencePointsText.split("\n").map((p) => p.trim()).filter(Boolean);
  const hasOptions = qType === "mcq" || qType === "multi_select";
  const hasPoints = qType === "short_answer" || qType === "open" || qType === "short_essay" || qType === "essay";
  // Blanks have their own preview of the sentence.
  const previewed: QuizQuestion | null =
    (qType === "fill_in_blank" ? "" : prompt.trim()) || explanation.trim()
      ? {
          type: qType,
          source: "manual",
          prompt: prompt.trim(),
          options: hasOptions ? [...new Set(options.filter(Boolean))] : undefined,
          answer: qType === "mcq" ? options[mcqCorrectIdx] : qType === "true_false" ? String(tfAnswer) : qType === "short_answer" ? shortAnswer.trim() : undefined,
          answers: qType === "multi_select" ? multiCorrect.map((i) => options[i]) : undefined,
          reference_points: hasPoints ? points : undefined,
          explanation: explanation.trim() || undefined,
          note_ids: editingQuestion?.note_ids,
        }
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const payload: Record<string, unknown> = isStandalone
      ? {
          note_ids: [],
          tags: followsNoteTags ? undefined : tags,
          type: qType,
          difficulty: difficulty || undefined,
          explanation: explanation.trim() || undefined,
        }
      : {
          note_id: note.id,
          type: qType,
          difficulty: difficulty || undefined,
          explanation: explanation.trim() || undefined,
        };

    if (qType === "fill_in_blank") {
      if (!fibParsed.displayPrompt.trim() || fibParsed.blanks.length === 0) {
        setError(
          zh
            ? "請輸入完整句子，並反白選取至少一處挖空（或使用 {{答案}} 標記）。"
            : "Enter a sentence and blank out at least one phrase using selection or {{answer}}.",
        );
        return;
      }
      payload.prompt = toTemplate(fibParsed.displayPrompt.trim());
      payload.blanks = fibParsed.blanks.map(toTemplate);
    } else {
      if (!prompt.trim()) {
        setError(zh ? "請輸入題目內容。" : "Please enter a question prompt.");
        return;
      }
      payload.prompt = prompt.trim();
    }

    if (qType === "mcq") {
      const cleaned = mcqOptions.map((o) => o.trim()).filter(Boolean);
      const chosenAns = (mcqOptions[mcqCorrectIdx] || "").trim();
      if (cleaned.length < 2) {
        setError(zh ? "選擇題至少需要 2 個非空選項。" : "MCQ requires at least 2 non-empty options.");
        return;
      }
      if (!chosenAns || !cleaned.includes(chosenAns)) {
        setError(zh ? "請確認已勾選一個非空的正確答案選項。" : "Select a non-empty option as the correct answer.");
        return;
      }
      payload.options = cleaned;
      payload.answer = chosenAns;
    } else if (qType === "multi_select") {
      const cleaned = mcqOptions.map((o) => o.trim()).filter(Boolean);
      const correct = multiCorrect
        .map((i) => (mcqOptions[i] || "").trim())
        .filter((o) => o && cleaned.includes(o));
      if (cleaned.length < 2 || new Set(cleaned).size !== cleaned.length) {
        setError(zh ? "多選題至少需要 2 個不重複的非空選項。" : "Multi-select needs at least 2 distinct non-empty options.");
        return;
      }
      if (correct.length === 0) {
        setError(zh ? "請至少勾選一個正確答案。" : "Mark at least one correct option.");
        return;
      }
      payload.options = cleaned;
      payload.answers = correct;
    } else if (qType === "true_false") {
      payload.answer = tfAnswer;
    } else if (qType === "short_answer") {
      if (!shortAnswer.trim()) {
        setError(zh ? "請輸入簡答題參考答案。" : "Please enter a reference answer.");
        return;
      }
      payload.answer = shortAnswer.trim();
      const pts = referencePointsText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      if (pts.length > 0) payload.rubric = pts;
    } else if (qType === "open" || qType === "short_essay" || qType === "essay") {
      const pts = referencePointsText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      payload.reference_points = pts;
      payload.rubric = pts;
    }

    if (VARIABLE_TYPES.includes(qType)) {
      const parsedVars = parseVariables(variablesText);
      if (parsedVars.error) {
        setError(
          zh
            ? `看不懂這行變數：「${parsedVars.error}」。格式例如 v = 40..120 step 10 或 t = 2, 3, 4`
            : `Cannot read variable line "${parsedVars.error}". Use e.g. v = 40..120 step 10 or t = 2, 3, 4`,
        );
        return;
      }
      if (parsedVars.variables) payload.variables = parsedVars.variables;
    }

    setSaving(true);
    try {
      const endpoint =
        isEditing && editingQuestion?.id
          ? `/api/questions/${encodeURIComponent(editingQuestion.id)}`
          : "/api/questions/manual";
      const res = await fetch(endpoint, {
        method: isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to save question");

      if (isEditing) {
        setSuccessMsg(zh ? "已更新題目！" : "Question updated!");
        showToast(zh ? "已更新題目" : "Question updated");
        onCreated();
        if (onSaved && data.question) {
          onSaved(data.question as QuizQuestion);
        }
      } else {
        setSuccessMsg(
          isStandalone
            ? zh
              ? "已新增獨立題目至題庫！"
              : "Standalone question added!"
            : zh
              ? "已新增題目至集中題庫！"
              : "Question added to question bank!",
        );
        showToast(
          isStandalone
            ? zh
              ? "已新增題目"
              : "Question added"
            : zh
              ? "已新增題目"
              : "Question added",
        );
        setPrompt("");
        setFibRawText("");
        setShortAnswer("");
        setReferencePointsText("");
        setExplanation("");
        setVariablesText("");
        setMcqOptions(["", "", "", ""]);
        setMcqCorrectIdx(0);
        setMultiCorrect([]);
        onCreated();
        if (onSaved && data.question) {
          onSaved(data.question as QuizQuestion);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const formContent = (
    <form
      onSubmit={handleSubmit}
      className={
        embedded
          ? "space-y-5"
          : "w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 space-y-5 shadow-2xl max-md:h-full max-md:max-h-none max-md:rounded-none max-md:border-0 max-md:px-5 max-md:pt-[max(1rem,env(safe-area-inset-top))] max-md:pb-[max(2rem,env(safe-area-inset-bottom))]"
      }
    >
      {!embedded && (
        <div className="flex items-center justify-between border-b border-zinc-200 pb-4">
          <h3 className="text-lg font-bold font-display text-zinc-950">
            {isEditing && isStandalone
              ? zh
                ? "編輯題目"
                : "Edit Question"
              : isStandalone
              ? zh
                ? "新增獨立題目"
                : "Add Standalone Question"
              : `${
                  isEditing
                    ? zh
                      ? "編輯題目"
                      : "Edit Question"
                    : zh
                      ? "新增題目"
                      : "Add Question"
                } · ${note.title}`}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Mode switcher (Manual vs AI) when creating a new question (note-linked or standalone) */}
      {!isEditing && (
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded-xl bg-zinc-100/90 p-1">
            <button
              type="button"
              onClick={() => setAiOpen(false)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                !aiOpen
                  ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              {zh ? "手動出題" : "Manual"}
            </button>
            <button
              type="button"
              onClick={() => setAiOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                aiOpen
                  ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Sparkles size={12} />
              <span>{zh ? "AI 出題" : "AI Generate"}</span>
            </button>
          </div>
        </div>
      )}

      {isStandalone && (
        <div className="space-y-2">
          <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
            {zh ? "標籤（選填，便於在題庫與綜合練習篩選）" : "Tags (optional)"}
          </label>
          {followsNoteTags ? (
            <p className="text-xs text-zinc-600">
              {zh ? "跟著連結的筆記：" : "From the linked note: "}
              {tagText(tags, lang, zh ? "無" : "none")}
            </p>
          ) : (
            <TagPicker value={tags} onChange={setTags} lang={lang} />
          )}
        </div>
      )}

      {!isEditing && aiOpen ? (
        <>
          <AiQuestionPanel
            note={note}
            tags={isStandalone ? tags : undefined}
            lang={lang}
            llmAvailable={llmAvailable}
            defaultType={qType}
            difficulty={difficulty}
            onCreated={onCreated}
          />
          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
            >
              {embedded ? (zh ? "返回" : "Back") : zh ? "關閉" : "Close"}
            </button>
          </div>
        </>
      ) : (
        <>

          {/* Question Type Selector */}
          <div className="space-y-3">
            <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
              {zh ? "題型" : "Question Type"}
            </label>
            <div className="flex flex-wrap gap-2">
              {QUESTION_TYPE_META.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setQType(item.id);
                    setError(null);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                    qType === item.id
                      ? "bg-zinc-950 text-white border-zinc-950"
                      : "bg-zinc-50 text-zinc-700 border-zinc-200 hover:border-zinc-500"
                  }`}
                >
                  {zh ? item.zh : item.en}
                </button>
              ))}
            </div>
          </div>

      <fieldset className="space-y-3">
        <legend className="text-xs font-semibold tracking-wide text-zinc-500">
          {zh ? "難度" : "Difficulty"}
        </legend>
        <div className="flex flex-wrap gap-2">
          {([
            { value: "", zh: "不限", en: "Unrated" },
            { value: 1, zh: "1★", en: "1★" },
            { value: 2, zh: "2★", en: "2★" },
            { value: 3, zh: "3★", en: "3★" },
            { value: 4, zh: "4★", en: "4★" },
            { value: 5, zh: "5★", en: "5★" },
          ] as const).map((level) => (
            <label key={String(level.value)} className="cursor-pointer">
              <input
                type="radio"
                name="question-difficulty"
                value={String(level.value)}
                checked={difficulty === level.value}
                onChange={() => setDifficulty(level.value)}
                className="peer sr-only"
              />
              <span className="block rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-xs font-medium font-mono text-zinc-700 transition-colors hover:border-zinc-500 peer-checked:border-zinc-950 peer-checked:bg-zinc-950 peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-zinc-950">
                {zh ? level.zh : level.en}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Fill in the Blanks Interactive Editor */}
      {qType === "fill_in_blank" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold tracking-wide text-zinc-500">
              {zh
                ? "題目句子（反白選取文字挖空，或直接輸入 {{答案}}）"
                : "Sentence (highlight text to blank, or wrap with {{answer}})"}
            </label>
            <button
              type="button"
              onClick={handleBlankSelection}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
            >
              <Scissors size={13} />
              <span>{zh ? "挖空選取" : "Blank"}</span>
            </button>
          </div>
          <textarea
            ref={fibTextareaRef}
            rows={3}
            value={fibRawText}
            onChange={(e) => setFibRawText(e.target.value)}
            placeholder={
              zh
                ? "例如：Scaled Dot-Product Attention 會將內積除以 {{sqrt(d_k)}} 來維持 {{variance}} 穩定。"
                : "e.g. Scaled Dot-Product Attention divides by {{sqrt(d_k)}} to stabilize {{variance}}."
            }
            className="w-full px-4 py-3 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm leading-relaxed"
          />

          {/* Live Preview + Removable Blank Chips */}
          {fibRawText.trim() && (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 space-y-3">
              <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                {zh ? "題目預覽" : "Live Preview"}
              </div>
              <div className="text-sm text-zinc-900 leading-relaxed">
                <QuestionNoteContext value={editingQuestion ? questionNoteId(editingQuestion) : note?.id}>
                  <MathText text={fibParsed.displayPrompt} />
                </QuestionNoteContext>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {fibParsed.blanks.length === 0 ? (
                  <span className="text-xs text-zinc-400">
                    {zh ? "尚未挖空任何片段。" : "No blanks selected yet."}
                  </span>
                ) : (
                  fibParsed.blanks.map((ans, idx) => (
                    <span
                      key={`${ans}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-zinc-300 text-xs font-mono text-zinc-900"
                    >
                      <span className="text-zinc-400">#{idx + 1}</span>
                      <MathText text={ans} />
                      <button
                        type="button"
                        onClick={() => handleRestoreBlank(idx)}
                        className="text-zinc-400 hover:text-zinc-900 cursor-pointer"
                        title={zh ? "還原此挖空" : "Restore this blank"}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Standard Prompt Input */
        <div className="space-y-1.5">
          <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
            {zh ? "題目" : "Prompt"}
          </label>
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={zh ? "輸入題目敘述..." : "Enter your question prompt..."}
            className="w-full field-sizing-content px-4 py-3 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm leading-relaxed"
          />
        </div>
      )}

      {/* Dynamic MCQ Options */}
      {(qType === "mcq" || qType === "multi_select") && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold tracking-wide text-zinc-500">
              {qType === "multi_select"
                ? zh
                  ? "選項（勾選所有正解，可複選）"
                  : "Options (check every correct one)"
                : zh
                  ? "選項（點擊圓點設為正解）"
                  : "Options (mark correct)"}
            </label>
            {mcqOptions.length < MAX_OPTIONS && (
              <button
                type="button"
                onClick={handleAddMcqOption}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-800 cursor-pointer"
              >
                <Plus size={12} />
                <span>{zh ? "新增選項" : "Add Option"}</span>
              </button>
            )}
          </div>
          <div className="space-y-2">
            {mcqOptions.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    qType === "multi_select"
                      ? setMultiCorrect((prev) =>
                          prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx].sort((a, b) => a - b),
                        )
                      : setMcqCorrectIdx(idx)
                  }
                  aria-pressed={qType === "multi_select" ? multiCorrect.includes(idx) : mcqCorrectIdx === idx}
                  className={`w-6 h-6 ${qType === "multi_select" ? "rounded-md" : "rounded-full"} border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    (qType === "multi_select" ? multiCorrect.includes(idx) : mcqCorrectIdx === idx)
                      ? "bg-zinc-950 border-zinc-950 text-white"
                      : "bg-white border-zinc-300 text-transparent hover:border-zinc-600"
                  }`}
                  title={zh ? "設為正確答案" : "Mark as correct"}
                >
                  <Check size={12} />
                </button>
                <textarea
                  rows={1}
                  value={opt}
                  onChange={(e) =>
                    setMcqOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                  placeholder={`${zh ? "選項" : "Option"} ${String.fromCharCode(65 + idx)}`}
                  className="flex-1 min-w-0 resize-none field-sizing-content px-3.5 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm"
                />
                {mcqOptions.length > 2 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveMcqOption(idx)}
                    className="p-2 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                    title={zh ? "移除此選項" : "Remove option"}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* True / False Selector */}
      {qType === "true_false" && (
        <div className="space-y-2">
          <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
            {zh ? "正解" : "Answer"}
          </label>
          <div className="flex gap-2.5">
            {([true, false] as const).map((val) => (
              <button
                key={String(val)}
                type="button"
                onClick={() => setTfAnswer(val)}
                className={`px-5 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
                  tfAnswer === val
                    ? "bg-zinc-950 text-white border-zinc-950"
                    : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-500"
                }`}
              >
                {val ? (zh ? "正確" : "True") : zh ? "錯誤" : "False"}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Short Answer */}
      {qType === "short_answer" && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wider block">
              {zh ? "參考答案" : "Reference Answer"}
            </label>
            <textarea
              rows={1}
              value={shortAnswer}
              onChange={(e) => setShortAnswer(e.target.value)}
              placeholder={zh ? "簡潔明確的標準答案..." : "Concise reference answer..."}
              className="w-full field-sizing-content px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm"
            />
          </div>
        </div>
      )}

      {/* Reference Points / Rubric for Short Answer, Open, Short Essay, Essay */}
      {(qType === "short_answer" ||
        qType === "open" ||
        qType === "short_essay" ||
        qType === "essay") && (
        <div className="space-y-1.5">
          <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
            {zh ? "參考要點（每行一點）" : "Reference Points (one per line)"}
          </label>
          <textarea
            rows={3}
            value={referencePointsText}
            onChange={(e) => setReferencePointsText(e.target.value)}
            placeholder={zh ? "要點 1...\n要點 2..." : "Key point 1...\nKey point 2..."}
            className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm"
          />
        </div>
      )}

      {/* Optional Explanation */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
          {zh ? "解析" : "Explanation"}
        </label>
        <textarea
          rows={2}
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          placeholder={zh ? "答完題後顯示的補充說明..." : "Optional explanation shown after answering..."}
          className="w-full field-sizing-content px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm"
        />
      </div>

      {VARIABLE_TYPES.includes(qType) && (
        <div className="space-y-1.5">
          <label className="text-xs font-semibold tracking-wide text-zinc-500 block">
            {zh ? "可變數字（選填）" : "Variable numbers (optional)"}
          </label>
          <textarea
            rows={2}
            value={variablesText}
            onChange={(e) => setVariablesText(e.target.value)}
            spellCheck={false}
            placeholder={zh ? "v = 40..120 step 10\nt = 2, 3, 4" : "v = 40..120 step 10\nt = 2, 3, 4"}
            className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm font-mono"
          />
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            {qType === "fill_in_blank"
              ? zh
                ? "每次練習隨機帶入數字。句子裡用 {=v} 插入數字，答案用公式，例如 {=v} × {=t} = {{{=v*t}}}。"
                : "Numbers are drawn each practice. Insert values with {=v}; blank answers can be formulas, e.g. {=v} × {=t} = {{{=v*t}}}."
              : zh
                ? "每次練習隨機帶入數字。題目、選項、答案與解析裡用 {{v}} 或 {{v*t}} 寫公式；干擾選項可寫成常見算錯的公式，例如 {{v+t}}。"
                : "Numbers are drawn each practice. Write {{v}} or {{v*t}} in the prompt, options, answer and explanation; distractors can be formulas for common mistakes, e.g. {{v+t}}."}
          </p>
        </div>
      )}

      {previewed && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 space-y-3">
          <div className="text-xs font-semibold tracking-wide text-zinc-500">{zh ? "預覽" : "Preview"}</div>
          <QuestionNoteContext value={note?.id}>
            <QuestionContentViewer question={previewed} lang={lang} hidePrompt={qType === "fill_in_blank"} />
          </QuestionNoteContext>
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            {zh
              ? "可以用表格、公式，以及連結筆記裡的圖片，例如 ![說明](img/圖.png)。"
              : "Tables, formulas and pictures of the linked note work, e.g. ![caption](img/figure.png)."}
          </p>
        </div>
      )}

      {error && (
        <div className="px-4 py-2.5 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-800">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="px-4 py-2.5 rounded-xl border border-zinc-900 bg-zinc-50 text-xs font-medium text-zinc-950">
          {successMsg}
        </div>
      )}

      <div className="flex justify-end gap-2.5 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
        >
          {embedded ? (zh ? "返回" : "Back") : zh ? "取消" : "Cancel"}
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
        >
          {saving ? (
            <Loader2 size={13} className="animate-spin" />
          ) : isEditing ? (
            <Check size={13} />
          ) : (
            <Plus size={13} />
          )}
          <span>{zh ? "儲存" : "Save"}</span>
        </button>
      </div>
        </>
      )}
    </form>
  );

  if (embedded) {
    return formContent;
  }

  return (
    <ModalShell
      open
      tier="nested"
      closeOnEscape={false}
      onClose={onClose}
      backdropClassName="fixed inset-0 z-[65] flex items-center justify-center bg-zinc-950/45 backdrop-blur-[2px] md:p-4"
    >
      {formContent}
    </ModalShell>
  );
}
