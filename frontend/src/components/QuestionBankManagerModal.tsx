import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Download, Link2, Loader2, Pencil, Plus, Search, Sparkles, Trash2, Unlink, X } from "lucide-react";
import { useToast } from "../context/toastContext";
import type { Note, QuestionMasteryItem, QuizQuestion } from "../types";
import type { MentorionLang } from "../i18n";
import { CustomSelect } from "./CustomSelect";
import { ManualQuestionComposer } from "./ManualQuestionComposer";
import { AiQuestionPanel } from "./AiQuestionPanel";
import { ConfirmDialog } from "./FeedbackOverlay";
import { QuestionContentViewer } from "./QuestionContentViewer";

interface QuestionBankManagerModalProps {
  note: Note;
  initialQuestions?: QuizQuestion[];
  lang?: MentorionLang;
  onChanged: () => void;
  onClose: () => void;
}

const TYPE_LABELS: Record<string, { zh: string; en: string }> = {
  all: { zh: "全部", en: "All" },
  mcq: { zh: "選擇題", en: "MCQ" },
  multi_select: { zh: "多選題", en: "Multi-select" },
  fill_in_blank: { zh: "填空題", en: "Fill in Blank" },
  true_false: { zh: "是非題", en: "True / False" },
  short_answer: { zh: "簡答題", en: "Short Answer" },
  open: { zh: "開放題", en: "Open" },
  short_essay: { zh: "短申論", en: "Short Essay" },
  essay: { zh: "申論題", en: "Essay" },
};

export function QuestionBankManagerModal({
  note,
  initialQuestions,
  lang = "zh-Hant",
  onChanged,
  onClose,
}: QuestionBankManagerModalProps) {
  const zh = lang === "zh-Hant";
  const { showToast } = useToast();
  const [questions, setQuestions] = useState<QuizQuestion[]>(() => initialQuestions ?? []);
  const [loading, setLoading] = useState(
    () => !(initialQuestions && initialQuestions.length > 0),
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "create" | "edit" | "ai">("list");
  const [editingQuestion, setEditingQuestion] = useState<QuizQuestion | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  // Empty set = no filter on that dimension. Difficulty 0 stands for "unlabelled".
  const [typeFilter, setTypeFilter] = useState<ReadonlySet<string>>(() => new Set());
  const [diffFilter, setDiffFilter] = useState<ReadonlySet<number>>(() => new Set());
  const [masteryFilter, setMasteryFilter] = useState<ReadonlySet<MasteryBucket>>(() => new Set());
  const [sortBy, setSortBy] = useState<QuestionSortKey>("default");
  const [masteryMap, setMasteryMap] = useState<Record<string, QuestionMasteryItem>>({});
  const [deletingQuestion, setDeletingQuestion] = useState<QuizQuestion | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  const [linkingQuestionId, setLinkingQuestionId] = useState<string | null>(null);
  const [allNotes, setAllNotes] = useState<Note[] | null>(null);
  const [linkDraftIds, setLinkDraftIds] = useState<number[]>([]);
  const [linkFilter, setLinkFilter] = useState("");
  const [linkSaving, setLinkSaving] = useState(false);
  const [llmAvailable, setLlmAvailable] = useState(false);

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

  const loadQuestions = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const [qRes, mRes] = await Promise.all([
          fetch(`/api/notes/${note.id}/questions`),
          fetch(`/api/questions/mastery?note_id=${note.id}`).catch(() => null),
        ]);
        const data = await qRes.json().catch(() => ({}));
        if (!qRes.ok) {
          throw new Error(data.detail || `Failed to load questions (${qRes.status})`);
        }
        setQuestions((data.questions || []) as QuizQuestion[]);
        if (mRes && mRes.ok) {
          const mData = await mRes.json().catch(() => null);
          if (mData && mData.mastery) {
            setMasteryMap(mData.mastery as Record<string, QuestionMasteryItem>);
          }
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [note.id],
  );

  useEffect(() => {
    void loadQuestions(Boolean(initialQuestions && initialQuestions.length > 0));
  }, [loadQuestions, initialQuestions]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || deletingQuestion) return;
      if (view !== "list") {
        setView("list");
        setEditingQuestion(null);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [view, deletingQuestion, onClose]);

  const typeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of questions) counts.set(q.type, (counts.get(q.type) ?? 0) + 1);
    return counts;
  }, [questions]);

  const diffCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const q of questions) {
      const d = difficultyOf(q);
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    // Stars ascending, unlabelled (0) last.
    return new Map([...counts].sort(([a], [b]) => (a || 9) - (b || 9)));
  }, [questions]);

  const masteryCounts = useMemo(() => {
    const counts = new Map<MasteryBucket, number>();
    for (const b of MASTERY_ORDER) counts.set(b, 0);
    for (const q of questions) {
      const bucket = masteryBucketOf(masteryScoreOf(q, masteryMap));
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    }
    return new Map([...counts].filter(([, count]) => count > 0));
  }, [questions, masteryMap]);

  const filteredQuestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = questions.filter((item) => {
      if (typeFilter.size > 0 && !typeFilter.has(item.type)) return false;
      if (diffFilter.size > 0 && !diffFilter.has(difficultyOf(item))) return false;
      if (
        masteryFilter.size > 0 &&
        !masteryFilter.has(masteryBucketOf(masteryScoreOf(item, masteryMap)))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.prompt.toLowerCase().includes(q) ||
        (item.explanation || "").toLowerCase().includes(q) ||
        String(item.answer ?? "").toLowerCase().includes(q) ||
        (item.options || []).some((o) => o.toLowerCase().includes(q)) ||
        (item.blanks || []).some((b) => b.toLowerCase().includes(q)) ||
        (item.reference_points || []).some((r) => r.toLowerCase().includes(q))
      );
    });

    if (sortBy === "default") return matched;

    return matched
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        if (sortBy === "mastery_asc" || sortBy === "mastery_desc") {
          const sa = masteryScoreOf(a.item, masteryMap);
          const sb = masteryScoreOf(b.item, masteryMap);
          const cmp = sortBy === "mastery_asc" ? sa - sb : sb - sa;
          return cmp !== 0 ? cmp : a.idx - b.idx;
        }
        if (sortBy === "difficulty_asc" || sortBy === "difficulty_desc") {
          const da = difficultyOf(a.item);
          const db = difficultyOf(b.item);
          if (sortBy === "difficulty_asc") {
            const cmp = (da || 9) - (db || 9);
            return cmp !== 0 ? cmp : a.idx - b.idx;
          }
          if (da === 0 && db !== 0) return 1;
          if (db === 0 && da !== 0) return -1;
          const cmp = db - da;
          return cmp !== 0 ? cmp : a.idx - b.idx;
        }
        if (sortBy === "recent") {
          const ta = a.item.id ? (masteryMap[a.item.id]?.last_practiced_at ?? "") : "";
          const tb = b.item.id ? (masteryMap[b.item.id]?.last_practiced_at ?? "") : "";
          if (!ta && tb) return 1;
          if (!tb && ta) return -1;
          const cmp = tb.localeCompare(ta);
          return cmp !== 0 ? cmp : a.idx - b.idx;
        }
        return a.idx - b.idx;
      })
      .map((entry) => entry.item);
  }, [questions, searchQuery, typeFilter, diffFilter, masteryFilter, masteryMap, sortBy]);

  const confirmDelete = async () => {
    if (!deletingQuestion?.id || deleteBusy) return;
    setDeleteBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/notes/${note.id}/questions/${encodeURIComponent(deletingQuestion.id)}`,
        { method: "DELETE" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to delete question (${res.status})`);
      }
      setQuestions((prev) => prev.filter((item) => item.id !== deletingQuestion.id));
      setDeletingQuestion(null);
      onChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setDeletingQuestion(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleUnlinkQuestion = async (q: QuizQuestion) => {
    if (!q.id || unlinkingId) return;
    setUnlinkingId(q.id);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/notes/${note.id}/questions/${encodeURIComponent(q.id)}/unlink`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to unlink question (${res.status})`);
      }
      setQuestions((prev) => prev.filter((item) => item.id !== q.id));
      onChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setUnlinkingId(null);
    }
  };

  const openLinkEditor = async (q: QuizQuestion) => {
    if (!q.id) return;
    if (linkingQuestionId === q.id) {
      setLinkingQuestionId(null);
      return;
    }
    const initialIds =
      q.note_ids && q.note_ids.length > 0
        ? q.note_ids
        : q.owner_note_id
          ? [q.owner_note_id]
          : [note.id];
    setLinkingQuestionId(q.id);
    setLinkDraftIds(initialIds);
    setLinkFilter("");
    if (allNotes === null) {
      try {
        const res = await fetch("/api/notes");
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) setAllNotes(data as Note[]);
        }
      } catch {
        // non-fatal
      }
    }
  };

  const saveQuestionLinks = async (q: QuizQuestion) => {
    if (!q.id || linkSaving) return;
    setLinkSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/questions/${encodeURIComponent(q.id)}/links`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_ids: linkDraftIds,
          category: q.category ?? note.category,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to update links (${res.status})`);
      }
      setLinkingQuestionId(null);
      showToast(
        linkDraftIds.length === 0
          ? zh
            ? "已解除所有筆記連結（題目保留於獨立題庫）"
            : "Unlinked from all notes (kept in standalone pool)"
          : zh
            ? `已更新題目連結（共 ${linkDraftIds.length} 篇筆記）`
            : `Updated links (${linkDraftIds.length} note(s))`,
      );
      await loadQuestions();
      onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      setLinkSaving(false);
    }
  };

  const getTypeLabel = (type: string) => {
    const meta = TYPE_LABELS[type];
    if (!meta) return type;
    return zh ? meta.zh : meta.en;
  };

  // Portal to <body>: callers such as RevisionCardModal sit inside transformed / backdrop-filtered
  // containers, which would otherwise clip this `fixed` overlay to their own box.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/45 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !deletingQuestion) onClose();
      }}
    >
      <div className="w-full max-w-4xl h-[min(85vh,760px)] flex flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-zinc-200 bg-zinc-50/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold font-display text-zinc-950 truncate">
                {view === "edit"
                  ? zh
                    ? "編輯題目"
                    : "Edit Question"
                  : view === "ai"
                    ? zh
                      ? "AI 出題"
                      : "AI Generate"
                  : view === "create"
                    ? zh
                      ? "新增題目"
                      : "Add Question"
                    : zh
                      ? "題庫"
                      : "Question Bank"}
              </h3>
              <span className="px-2 py-0.5 rounded-full border border-zinc-200 bg-white text-[11px] font-mono text-zinc-700 font-semibold shrink-0">
                {loading && questions.length === 0
                  ? (note.question_ids?.length ?? 0)
                  : questions.length}{" "}
                {zh ? "題" : "Qs"}
              </span>
            </div>
            <p className="text-xs text-zinc-500 truncate mt-0.5">{note.title}</p>
          </div>

          <div className="flex items-center gap-2">
            {view === "list" ? (
              <>
                {questions.length > 0 && (
                  <div className="inline-flex items-center rounded-xl border border-zinc-200 bg-white overflow-hidden text-xs font-medium">
                    <span className="pl-3 pr-1.5 text-zinc-400" aria-hidden>
                      <Download size={13} />
                    </span>
                    <a
                      href={`/api/notes/${note.id}/questions/export?format=csv`}
                      download
                      className="px-2 py-2 text-zinc-800 hover:bg-zinc-100"
                      title={zh ? "匯出 CSV（可匯入試算表或 Anki）" : "Export CSV (spreadsheet / Anki import)"}
                    >
                      CSV
                    </a>
                    <a
                      href={`/api/notes/${note.id}/questions/export?format=md`}
                      download
                      className="px-2 py-2 pr-3 text-zinc-800 hover:bg-zinc-100 border-l border-zinc-200"
                      title={zh ? "匯出 Markdown 考卷（附解答）" : "Export Markdown exam (with answers)"}
                    >
                      {zh ? "考卷" : "Exam"}
                    </a>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setView("ai")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-900 text-zinc-800 text-xs font-medium cursor-pointer transition-colors"
                >
                  <Sparkles size={13} />
                  <span>{zh ? "AI 出題" : "Generate"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingQuestion(null);
                    setView("create");
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors"
                >
                  <Plus size={14} />
                  <span>{zh ? "新增" : "Add"}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setView("list");
                  setEditingQuestion(null);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-900 text-zinc-800 text-xs font-medium cursor-pointer transition-colors"
              >
                <ArrowLeft size={14} />
                <span>{zh ? "返回" : "Back"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-2 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-200/60 cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {errorMsg && (
            <div className="px-4 py-2.5 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-800">
              {errorMsg}
            </div>
          )}

          {view === "list" ? (
            <>
              {/* Filter & Sort Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1">
                  <Search
                    size={14}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      zh ? "搜尋題目敘述、選項、答案或解析..." : "Search prompts, options, answers..."
                    }
                    className="w-full pl-9 pr-4 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs text-zinc-900"
                  />
                </div>
                {questions.length > 0 && (
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-semibold text-zinc-500">
                      {zh ? "排序" : "Sort"}
                    </span>
                    <CustomSelect
                      size="sm"
                      className="w-44"
                      ariaLabel={zh ? "題目排序" : "Sort questions"}
                      value={sortBy}
                      onChange={(val) => setSortBy(val as QuestionSortKey)}
                      options={[
                        { value: "default", label: zh ? "預設順序" : "Default order" },
                        { value: "mastery_asc", label: zh ? "熟練度：低 → 高" : "Mastery: Low → High" },
                        { value: "mastery_desc", label: zh ? "熟練度：高 → 低" : "Mastery: High → Low" },
                        { value: "difficulty_asc", label: zh ? "難度：1★ → 5★" : "Difficulty: 1★ → 5★" },
                        { value: "difficulty_desc", label: zh ? "難度：5★ → 1★" : "Difficulty: 5★ → 1★" },
                        { value: "recent", label: zh ? "最近練習優先" : "Recently practiced" },
                      ]}
                    />
                  </div>
                )}
              </div>

              {questions.length > 0 && (
                <div className="space-y-2">
                  <FilterRow
                    label={zh ? "題型" : "Type"}
                    allLabel={zh ? "全部" : "All"}
                    total={questions.length}
                    entries={[...typeCounts].map(([tp, n]) => ({ key: tp, label: getTypeLabel(tp), count: n }))}
                    selected={typeFilter}
                    onChange={setTypeFilter}
                  />
                  <FilterRow
                    label={zh ? "難度" : "Difficulty"}
                    allLabel={zh ? "全部" : "All"}
                    total={questions.length}
                    entries={[...diffCounts].map(([d, n]) => ({
                      key: d,
                      label: d === 0 ? (zh ? "未標" : "Unrated") : "★".repeat(d),
                      count: n,
                    }))}
                    selected={diffFilter}
                    onChange={setDiffFilter}
                  />
                  <FilterRow
                    label={zh ? "熟練度" : "Mastery"}
                    allLabel={zh ? "全部" : "All"}
                    total={questions.length}
                    entries={[...masteryCounts].map(([b, n]) => ({
                      key: b,
                      label: masteryBucketLabel(b, zh),
                      count: n,
                    }))}
                    selected={masteryFilter}
                    onChange={setMasteryFilter}
                  />
                  {(typeFilter.size > 0 || diffFilter.size > 0 || masteryFilter.size > 0) && (
                    <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                      <span>
                        {zh
                          ? `顯示 ${filteredQuestions.length} / ${questions.length} 題`
                          : `Showing ${filteredQuestions.length} of ${questions.length}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTypeFilter(new Set());
                          setDiffFilter(new Set());
                          setMasteryFilter(new Set());
                        }}
                        className="underline underline-offset-2 hover:text-zinc-900 cursor-pointer"
                      >
                        {zh ? "清除篩選" : "Clear filters"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Question List */}
              {loading ? (
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-zinc-500">
                  <Loader2 size={15} className="animate-spin" />
                  <span>{zh ? "載入集中題庫中..." : "Loading question bank..."}</span>
                </div>
              ) : filteredQuestions.length === 0 ? (
                <div className="py-16 text-center space-y-3 border border-dashed border-zinc-200 rounded-2xl bg-zinc-50/50">
                  <p className="text-xs text-zinc-500">
                    {questions.length === 0
                      ? zh
                        ? "此筆記目前還沒有題目。"
                        : "No questions exist for this note yet."
                      : zh
                        ? "沒有符合搜尋條件的題目。"
                        : "No questions match your current filter."}
                  </p>
                  {questions.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingQuestion(null);
                        setView("create");
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
                    >
                      <Plus size={14} />
                      <span>{zh ? "新增第一題" : "Add First Question"}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredQuestions.map((q, idx) => {
                    const diffStars =
                      typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5
                        ? q.difficulty
                        : null;
                    const mScore = masteryScoreOf(q, masteryMap);
                    const mMeta = masteryMetaOf(mScore, zh);

                    return (
                      <div
                        key={q.id || `${idx}-${q.prompt.slice(0, 16)}`}
                        className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-zinc-500">
                            <span className="font-semibold text-zinc-900">#{idx + 1}</span>
                            <span>·</span>
                            <span className="font-sans text-zinc-700 font-medium">
                              {getTypeLabel(q.type)}
                            </span>
                            {diffStars !== null && (
                              <>
                                <span>·</span>
                                <span className="text-zinc-800 tracking-tight">
                                  {"★".repeat(diffStars)}
                                  <span className="text-zinc-300">{"★".repeat(5 - diffStars)}</span>
                                </span>
                              </>
                            )}
                            <span>·</span>
                            <span className={`inline-flex items-center gap-1 font-sans font-medium ${mMeta.textClass}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${mMeta.dotClass}`} />
                              <span>{mMeta.label}</span>
                            </span>
                            {q.bloom_level && (
                              <>
                                <span>·</span>
                                <span>{q.bloom_level}</span>
                              </>
                            )}
                            <span>·</span>
                            <span className="text-zinc-400">{q.source}</span>
                            {(q.note_ids?.length ?? 0) > 1 && (
                              <>
                                <span>·</span>
                                <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-white font-sans font-medium">
                                  {zh ? `跨 ${q.note_ids!.length} 篇` : `${q.note_ids!.length} notes`}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!q.id}
                              onClick={() => void openLinkEditor(q)}
                              title={
                                zh
                                  ? "管理此題所連結的筆記（可新增連結或解除連結）"
                                  : "Manage linked notes (link or unlink)"
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium disabled:opacity-40 cursor-pointer transition-colors ${
                                linkingQuestionId === q.id
                                  ? "bg-zinc-900 text-white border-zinc-900"
                                  : "border-zinc-200 bg-white hover:border-zinc-900 text-zinc-700"
                              }`}
                            >
                              <Link2 size={11} />
                              <span>{zh ? "管理連結" : "Manage Links"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={!q.id}
                              onClick={() => {
                                setEditingQuestion(q);
                                setView("edit");
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-zinc-800 text-[11px] font-medium disabled:opacity-40 cursor-pointer transition-colors"
                            >
                              <Pencil size={11} />
                              <span>{zh ? "編輯" : "Edit"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={!q.id}
                              onClick={() => setDeletingQuestion(q)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-950 hover:text-white hover:border-zinc-950 text-zinc-600 text-[11px] font-medium disabled:opacity-40 cursor-pointer transition-colors"
                            >
                              <Trash2 size={11} />
                              <span>{zh ? "刪除" : "Delete"}</span>
                            </button>
                          </div>
                        </div>

                        <QuestionContentViewer question={q} lang={lang} />

                        {linkingQuestionId === q.id && (
                          <div className="rounded-lg border border-zinc-200 bg-white p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-zinc-700">
                                {zh
                                  ? `連結筆記（已選 ${linkDraftIds.length} 篇；可全不選以移至獨立題庫）`
                                  : `Linked Notes (${linkDraftIds.length} selected; empty = standalone)`}
                              </span>
                              <input
                                type="text"
                                value={linkFilter}
                                onChange={(e) => setLinkFilter(e.target.value)}
                                placeholder={zh ? "篩選筆記..." : "Filter notes..."}
                                className="px-2.5 py-1 rounded-md border border-zinc-200 bg-zinc-50 text-[11px] focus:bg-white focus:border-zinc-400 focus:outline-none"
                              />
                            </div>
                            <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {(allNotes ?? [note])
                                .filter((n) => {
                                  const f = linkFilter.trim().toLowerCase();
                                  return (
                                    !f ||
                                    n.title.toLowerCase().includes(f) ||
                                    n.category.toLowerCase().includes(f)
                                  );
                                })
                                .map((n) => {
                                  const checked = linkDraftIds.includes(n.id);
                                  return (
                                    <button
                                      key={n.id}
                                      type="button"
                                      onClick={() =>
                                        setLinkDraftIds((prev) =>
                                          prev.includes(n.id)
                                            ? prev.filter((id) => id !== n.id)
                                            : [...prev, n.id],
                                        )
                                      }
                                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-[11px] cursor-pointer ${
                                        checked
                                          ? "border-zinc-950 bg-zinc-950 text-white"
                                          : "border-zinc-200 bg-zinc-50 hover:border-zinc-400 text-zinc-800"
                                      }`}
                                    >
                                      <span className="truncate">{n.title}</span>
                                      {checked && <Check size={11} className="shrink-0" />}
                                    </button>
                                  );
                                })}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                disabled={linkSaving || unlinkingId === q.id}
                                onClick={() => void handleUnlinkQuestion(q)}
                                title={zh ? "移除此題與目前筆記的連結" : "Unlink from this note"}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50/70 hover:border-rose-400 text-rose-700 text-[11px] font-medium disabled:opacity-40 cursor-pointer transition-colors"
                              >
                                {unlinkingId === q.id ? (
                                  <Loader2 size={11} className="animate-spin" />
                                ) : (
                                  <Unlink size={11} />
                                )}
                                <span>{zh ? "解除此筆記連結" : "Unlink this note"}</span>
                              </button>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={linkSaving}
                                  onClick={() => setLinkingQuestionId(null)}
                                  className="px-2.5 py-1 rounded-lg border border-zinc-200 text-[11px] text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                                >
                                  {zh ? "取消" : "Cancel"}
                                </button>
                                <button
                                  type="button"
                                  disabled={linkSaving}
                                  onClick={() => void saveQuestionLinks(q)}
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-[11px] font-medium cursor-pointer"
                                >
                                  {linkSaving && <Loader2 size={11} className="animate-spin" />}
                                  <span>{zh ? "儲存連結" : "Save Links"}</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : view === "ai" ? (
            <AiQuestionPanel
              note={note}
              lang={lang}
              llmAvailable={llmAvailable}
              defaultType="mcq"
              difficulty=""
              existingQuestionCount={questions.length}
              onCreated={() => {
                void loadQuestions();
                onChanged();
              }}
            />
          ) : (
            <ManualQuestionComposer
              note={note}
              lang={lang}
              embedded
              editingQuestion={view === "edit" ? editingQuestion : null}
              onCreated={() => {
                void loadQuestions();
                onChanged();
              }}
              onSaved={() => {
                if (view === "edit") {
                  setView("list");
                  setEditingQuestion(null);
                }
              }}
              onClose={() => {
                setView("list");
                setEditingQuestion(null);
              }}
            />
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deletingQuestion)}
        title={zh ? "刪除題目" : "Delete Question"}
        message={
          deletingQuestion
            ? zh
              ? `確定要從此筆記的集中題庫刪除這題嗎？此操作會同步移除該題的熟練度追蹤，外部唯讀筆記檔案不會受到影響。\n\n「${deletingQuestion.prompt.slice(0, 120)}${deletingQuestion.prompt.length > 120 ? "..." : ""}」`
              : `Delete this question from the centralized question bank? Mastery state for this question will be cleared; external read-only notes are untouched.`
            : ""
        }
        confirmLabel={zh ? "確認刪除" : "Delete"}
        cancelLabel={zh ? "取消" : "Cancel"}
        destructive
        busy={deleteBusy}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!deleteBusy) setDeletingQuestion(null);
        }}
      />
    </div>,
    document.body,
  );
}

/** 1-5 stars, or 0 when the question has no valid difficulty label. */
function difficultyOf(q: QuizQuestion): number {
  return typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5 ? q.difficulty : 0;
}

type MasteryBucket = "unseen" | "weak" | "fair" | "mastered";
type QuestionSortKey =
  | "default"
  | "mastery_asc"
  | "mastery_desc"
  | "difficulty_asc"
  | "difficulty_desc"
  | "recent";

const MASTERY_ORDER: MasteryBucket[] = ["unseen", "weak", "fair", "mastered"];

function masteryScoreOf(
  q: QuizQuestion,
  masteryMap: Record<string, QuestionMasteryItem>,
): number {
  return q.id && masteryMap[q.id] ? masteryMap[q.id].mastery_score : 0;
}

function masteryBucketOf(score: number): MasteryBucket {
  if (score <= 0) return "unseen";
  if (score <= 2) return "weak";
  if (score === 3) return "fair";
  return "mastered";
}

function masteryBucketLabel(bucket: MasteryBucket, zh: boolean): string {
  switch (bucket) {
    case "unseen":
      return zh ? "未練過" : "Unseen";
    case "weak":
      return zh ? "不熟 (1–2)" : "Weak (1–2)";
    case "fair":
      return zh ? "模糊 (3)" : "Fair (3)";
    case "mastered":
      return zh ? "精熟 (4–5)" : "Mastered (4–5)";
  }
}

function masteryMetaOf(score: number, zh: boolean) {
  if (score <= 0) {
    return {
      dotClass: "bg-zinc-300",
      textClass: "text-zinc-500",
      label: zh ? "未練過" : "Unseen",
    };
  }
  if (score <= 2) {
    return {
      dotClass: "bg-rose-500",
      textClass: "text-rose-700",
      label: zh ? `不熟 ${score}/5` : `Weak ${score}/5`,
    };
  }
  if (score === 3) {
    return {
      dotClass: "bg-amber-400",
      textClass: "text-amber-700",
      label: zh ? "模糊 3/5" : "Fair 3/5",
    };
  }
  return {
    dotClass: "bg-emerald-500",
    textClass: "text-emerald-700",
    label: zh ? `精熟 ${score}/5` : `Mastered ${score}/5`,
  };
}

interface FilterEntry<K> {
  key: K;
  label: string;
  count: number;
}

/** One labelled row of toggle chips; an empty selection means "all". */
function FilterRow<K extends string | number>({
  label,
  allLabel,
  total,
  entries,
  selected,
  onChange,
}: {
  label: string;
  allLabel: string;
  total: number;
  entries: FilterEntry<K>[];
  selected: ReadonlySet<K>;
  onChange: (next: ReadonlySet<K>) => void;
}) {
  const chip = (active: boolean) =>
    `px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
      active ? "bg-zinc-950 text-white border-zinc-950" : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-500"
    }`;
  const toggle = (key: K) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    // Selecting every value is the same as no filter.
    onChange(next.size === entries.length ? new Set() : next);
  };
  return (
    <div className="flex items-start gap-2">
      <span className="shrink-0 w-12 pt-1.5 text-[11px] font-semibold text-zinc-500">{label}</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        <button type="button" aria-pressed={selected.size === 0} onClick={() => onChange(new Set())} className={chip(selected.size === 0)}>
          {allLabel} <span className="opacity-60 font-mono">{total}</span>
        </button>
        {entries.map((e) => (
          <button
            key={String(e.key)}
            type="button"
            aria-pressed={selected.has(e.key)}
            onClick={() => toggle(e.key)}
            className={chip(selected.has(e.key))}
          >
            {e.label} <span className="opacity-60 font-mono">{e.count}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
