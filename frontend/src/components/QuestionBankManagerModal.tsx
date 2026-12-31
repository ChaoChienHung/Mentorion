import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Download, Link2, Loader2, Pencil, Plus, Search, Sparkles, Trash2, Unlink, X } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { usePhone } from "../hooks/usePhone";
import type { Note, QuestionBankEntry, QuestionMasteryItem, QuizQuestion } from "../types";
import type { MentorionLang } from "../i18n";
import {
  getMasteryBucket,
  getMasteryBucketLabel,
  getMasteryDotMeta,
  getQuestionTypeLabel,
  MASTERY_BUCKET_ORDER,
  type MasteryBucket,
} from "../utils/questionMeta";
import { CopyIdButton } from "./CopyIdButton";
import { CustomSelect } from "./CustomSelect";
import { ManualQuestionComposer } from "./ManualQuestionComposer";
import { AiQuestionPanel } from "./AiQuestionPanel";
import { ConfirmDialog } from "./FeedbackOverlay";
import { ModalShell } from "./ModalShell";
import { FilterSheetFooter, PhoneListHeader } from "./PhoneListHeader";
import { PhoneOptionRow } from "./PhoneOptionRow";
import { PhoneSheet, SheetAction } from "./PhoneSheet";
import { PhoneTopBar } from "./PhoneTopBar";
import { QuestionContentViewer } from "./QuestionContentViewer";
import { QuestionLinkPickerModal } from "./QuestionLinkPickerModal";
import { QuestionRow } from "./QuestionRow";
import { tagSearchText } from "../utils/tags";

interface QuestionBankManagerModalProps {
  note: Note;
  initialQuestions?: QuizQuestion[];
  lang?: MentorionLang;
  onChanged: () => void;
  onClose: () => void;
}

export function QuestionBankManagerModal({
  note,
  initialQuestions,
  lang = "zh-Hant",
  onChanged,
  onClose,
}: QuestionBankManagerModalProps) {
  const zh = lang === "zh-Hant";
  const phone = usePhone();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const { notifySuccess, notifyError } = useActionNotify();
  const [questions, setQuestions] = useState<QuizQuestion[]>(() => initialQuestions ?? []);
  const [loading, setLoading] = useState(
    () => !(initialQuestions && initialQuestions.length > 0),
  );
  const showLoadingSpinner = useDelayedLoading(loading);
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
    for (const b of MASTERY_BUCKET_ORDER) counts.set(b, 0);
    for (const q of questions) {
      const bucket = getMasteryBucket(masteryScoreOf(q, masteryMap));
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
        !masteryFilter.has(getMasteryBucket(masteryScoreOf(item, masteryMap)))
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
      notifySuccess(zh ? "已刪除題目" : "Question deleted");
      onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      notifyError(msg);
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
      notifySuccess(
        zh ? "已移至未連結" : "Moved to unlinked",
      );
      onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      notifyError(msg);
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

  const saveQuestionLinks = async (q: QuizQuestion, noteIds: number[] = linkDraftIds) => {
    if (!q.id || linkSaving) return;
    setLinkSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/questions/${encodeURIComponent(q.id)}/links`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_ids: noteIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to update links (${res.status})`);
      }
      setLinkingQuestionId(null);
      notifySuccess(
        noteIds.length === 0
          ? zh
            ? "已解除所有連結"
            : "Unlinked from all notes"
          : zh
            ? `已連結 ${noteIds.length} 篇筆記`
            : `Updated links (${noteIds.length} note(s))`,
      );
      await loadQuestions();
      onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      notifyError(msg);
    } finally {
      setLinkSaving(false);
    }
  };

  const getTypeLabel = (type: string) => getQuestionTypeLabel(type, lang);

  const editor = view === "ai" ? (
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
  );
  const confirmDeletion = (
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
  );

  if (phone) {
    const back = () => {
      if (view === "list") return onClose();
      setView("list");
      setEditingQuestion(null);
    };
    const filterRow = <K extends string | number>(
      label: string,
      entries: [K, string, number][],
      selected: ReadonlySet<K>,
      onChange: (next: ReadonlySet<K>) => void,
    ) => (
      <PhoneOptionRow
        multiple
        label={label}
        options={[
          { key: "all", label: zh ? "全部" : "All", selected: selected.size === 0, onSelect: () => onChange(new Set()) },
          ...entries.map(([key, text, count]) => ({
            key: String(key),
            label: text,
            count,
            selected: selected.has(key),
            onSelect: () => onChange(toggled(selected, key, entries.length)),
          })),
        ]}
      />
    );
    const sorts: [QuestionSortKey, string][] = [
      ["default", zh ? "預設" : "Default"],
      ["mastery_asc", zh ? "最不熟" : "Weakest"],
      ["mastery_desc", zh ? "最熟" : "Strongest"],
      ["difficulty_asc", zh ? "由易到難" : "Easiest"],
      ["difficulty_desc", zh ? "由難到易" : "Hardest"],
      ["recent", zh ? "最近練習" : "Recent"],
    ];
    const clearFilters = () => {
      setTypeFilter(new Set());
      setDiffFilter(new Set());
      setMasteryFilter(new Set());
      setSortBy("default");
    };
    const total = questions.length;
    const shown = filteredQuestions.length;
    const linking = questions.find((q) => q.id && q.id === linkingQuestionId);
    const exportLink = "flex min-h-12 w-full items-center gap-3 text-sm font-medium text-zinc-900";
    return (
      <>
        <ModalShell
          open
          closeOnEscape={false}
          closeOnBackdrop={false}
          dismissDisabled={Boolean(deletingQuestion)}
          onClose={onClose}
          onBack={back}
          backdropClassName="fixed inset-0 z-[60] flex flex-col bg-white text-left text-zinc-950"
        >
          <PhoneTopBar
            lang={lang}
            onBack={back}
            onMore={view === "list" ? () => setMoreOpen(true) : undefined}
            className="shrink-0"
            action={
              view === "list" && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingQuestion(null);
                    setView("create");
                  }}
                  aria-label={zh ? "新增題目" : "New question"}
                  className="shrink-0 p-3 text-zinc-900"
                >
                  <Plus size={20} />
                </button>
              )
            }
          >
            <span className="truncate text-sm font-semibold">
              {view === "edit"
                ? zh ? "編輯題目" : "Edit question"
                : view === "ai"
                  ? zh ? "AI 出題" : "Generate with AI"
                  : view === "create"
                    ? zh ? "新增題目" : "New question"
                    : zh ? "題庫" : "Question bank"}
            </span>
          </PhoneTopBar>
          {/* Hidden under the editor, so the list keeps its place */}
          <div className={view === "list" ? "flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))]" : "hidden"}>
            <PhoneListHeader
              lang={lang}
              search={searchQuery}
              onSearch={setSearchQuery}
              placeholder={zh ? "搜尋題目" : "Search questions"}
              filterCount={[typeFilter.size, diffFilter.size, masteryFilter.size].filter(Boolean).length + (sortBy === "default" ? 0 : 1)}
              onOpenFilters={() => setFiltersOpen(true)}
              count={`${shown === total ? total : `${shown} / ${total}`} ${zh ? "題" : "questions"} · ${note.title}`}
            />
            {errorMsg && <p className="mb-3 rounded-xl bg-zinc-100 px-4 py-3 text-sm text-zinc-800">{errorMsg}</p>}
            {loading ? (
              showLoadingSpinner && <Loader2 size={18} className="mx-auto my-16 animate-spin text-zinc-400" />
            ) : shown === 0 ? (
              <p className="border-t border-zinc-200 py-16 text-center text-sm text-zinc-500">
                {total === 0
                  ? zh ? "這篇筆記還沒有題目，按右上角的＋新增。" : "No questions yet. Tap + to add one."
                  : zh ? "沒有符合的題目。" : "No matching questions."}
              </p>
            ) : (
              <ul className="divide-y divide-zinc-200 border-t border-zinc-200">
                {filteredQuestions.map((q, idx) => (
                  <QuestionRow
                    key={q.id || idx}
                    entry={asBankEntry(q, masteryMap)}
                    lang={lang}
                    phone
                    selecting={false}
                    selected={false}
                    expanded={expanded.has(q.id ?? "")}
                    showNotes={false}
                    onToggleSelected={() => {}}
                    onToggleExpanded={(id) => setExpanded((prev) => toggled(prev, id))}
                    onEdit={() => {
                      setEditingQuestion(q);
                      setView("edit");
                    }}
                    onLinks={() => void openLinkEditor(q)}
                    onDelete={() => setDeletingQuestion(q)}
                  />
                ))}
              </ul>
            )}
          </div>
          {view !== "list" && (
            <div className="flex-1 overflow-y-auto overscroll-contain px-5 pt-5 pb-[max(2rem,env(safe-area-inset-bottom))]">{editor}</div>
          )}
        </ModalShell>

        <PhoneSheet
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          title={zh ? "篩選與排序" : "Filter and sort"}
          lang={lang}
          footer={
            <FilterSheetFooter
              lang={lang}
              onClear={clearFilters}
              onDone={() => setFiltersOpen(false)}
              resultLabel={zh ? `看 ${shown} 題` : `Show ${shown}`}
            />
          }
        >
          {filterRow(zh ? "題型" : "Type", [...typeCounts].map(([type, n]) => [type, getTypeLabel(type), n]), typeFilter, setTypeFilter)}
          {filterRow(
            zh ? "難度" : "Level",
            [...diffCounts].map(([d, n]) => [d, d === 0 ? (zh ? "未分級" : "Unrated") : `${d} ★`, n]),
            diffFilter,
            setDiffFilter,
          )}
          {filterRow(
            zh ? "熟練度" : "Mastery",
            [...masteryCounts].map(([b, n]) => [b, getMasteryBucketLabel(b, lang), n]),
            masteryFilter,
            setMasteryFilter,
          )}
          <PhoneOptionRow
            label={zh ? "排序" : "Sort"}
            options={sorts.map(([key, label]) => ({ key, label, selected: sortBy === key, onSelect: () => setSortBy(key) }))}
          />
        </PhoneSheet>

        <PhoneSheet open={moreOpen} onClose={() => setMoreOpen(false)} title={note.title} lang={lang}>
          <SheetAction
            icon={<Sparkles size={17} />}
            label={zh ? "AI 出題" : "Generate with AI"}
            onClick={() => {
              setMoreOpen(false);
              setView("ai");
            }}
          />
          {total > 0 &&
            (
              [
                ["csv", zh ? "匯出 CSV" : "Export CSV", zh ? "試算表、Anki" : "Spreadsheet, Anki"],
                ["md", zh ? "匯出考卷" : "Export exam", zh ? "Markdown，附解答" : "Markdown with answers"],
              ] as const
            ).map(([format, label, detail]) => (
              <a
                key={format}
                href={`/api/notes/${note.id}/questions/export?format=${format}`}
                download
                onClick={() => setMoreOpen(false)}
                className={exportLink}
              >
                <Download size={17} className="shrink-0 text-zinc-500" />
                <span className="flex-1">{label}</span>
                <span className="text-xs text-zinc-500">{detail}</span>
              </a>
            ))}
        </PhoneSheet>

        {linking && (
          <QuestionLinkPickerModal
            open
            notes={allNotes ?? [note]}
            lang={lang}
            questionCount={1}
            initialNoteIds={linkDraftIds}
            saving={linkSaving}
            onSubmit={(noteIds) => void saveQuestionLinks(linking, noteIds)}
            onClose={() => setLinkingQuestionId(null)}
          />
        )}
        {confirmDeletion}
      </>
    );
  }

  return (
    <ModalShell
      open
      tier="base"
      closeOnEscape={false}
      dismissDisabled={Boolean(deletingQuestion)}
      onClose={onClose}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[min(85vh,760px)] flex flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl overflow-hidden"
      >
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
                      label: getMasteryBucketLabel(b, lang),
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
                showLoadingSpinner ? (
                  <div className="py-16 flex items-center justify-center gap-2 text-xs text-zinc-500">
                    <Loader2 size={15} className="animate-spin" />
                    <span>{zh ? "載入集中題庫中..." : "Loading question bank..."}</span>
                  </div>
                ) : null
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
                    const mMeta = getMasteryDotMeta(mScore, lang);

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
                            <CopyIdButton id={q.id} lang={lang} />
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
                                    tagSearchText(n.tags, lang).includes(f)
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
          ) : (
            editor
          )}
        </div>
      </div>

      {confirmDeletion}
    </ModalShell>
  );
}

/** `selected` with `key` switched; selecting all `total` values is the same as no filter. */
function toggled<K>(selected: ReadonlySet<K>, key: K, total = Infinity): ReadonlySet<K> {
  const next = new Set(selected);
  if (!next.delete(key)) next.add(key);
  return next.size === total ? new Set() : next;
}

function asBankEntry(question: QuizQuestion, masteryMap: Record<string, QuestionMasteryItem>): QuestionBankEntry {
  const m = question.id ? masteryMap[question.id] : undefined;
  return {
    question,
    linked_notes: [],
    mastery_score: m?.mastery_score ?? null,
    attempts: m?.attempts ?? 0,
    correct_count: m?.correct_count ?? 0,
    last_practiced_at: m?.last_practiced_at ?? null,
    next_review_date: m?.next_review_date,
    created_at: null,
    updated_at: null,
  };
}

/** 1-5 stars, or 0 when the question has no valid difficulty label. */
function difficultyOf(q: QuizQuestion): number {
  return typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5 ? q.difficulty : 0;
}

type QuestionSortKey =
  | "default"
  | "mastery_asc"
  | "mastery_desc"
  | "difficulty_asc"
  | "difficulty_desc"
  | "recent";

function masteryScoreOf(
  q: QuizQuestion,
  masteryMap: Record<string, QuestionMasteryItem>,
): number {
  return q.id && masteryMap[q.id] ? masteryMap[q.id].mastery_score : 0;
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
            onClick={() => onChange(toggled(selected, e.key, entries.length))}
            className={chip(selected.has(e.key))}
          >
            {e.label} <span className="opacity-60 font-mono">{e.count}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
