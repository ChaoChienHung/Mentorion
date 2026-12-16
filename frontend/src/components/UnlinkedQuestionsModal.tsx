import { useCallback, useEffect, useMemo, useState } from "react";
import { MathText } from "./MathText";
import { ArrowRightLeft, CheckSquare, Loader2, Plus, Search, Square, Trash2, Unlink, X } from "lucide-react";
import type { Note, QuizQuestion } from "../types";
import type { MentorionLang } from "../i18n";
import type { CategoryOption } from "./CategoryCombobox";
import { ConfirmDialog } from "./FeedbackOverlay";
import { CustomSelect } from "./CustomSelect";
import { ManualQuestionComposer } from "./ManualQuestionComposer";
import { getCategorySuffix } from "../utils/category";
import { getQuestionTypeLabel } from "../utils/questionMeta";

interface UnlinkedQuestionsModalProps {
  notes: Note[];
  lang?: MentorionLang;
  onChanged: () => void;
  onClose: () => void;
}

export function UnlinkedQuestionsModal({
  notes,
  lang = "zh-Hant",
  onChanged,
  onClose,
}: UnlinkedQuestionsModalProps) {
  const zh = lang === "zh-Hant";
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [noteFilter, setNoteFilter] = useState("");
  const [targetNoteId, setTargetNoteId] = useState<number | "">("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);

  const existingCategories = useMemo<CategoryOption[]>(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      const cat = (n.category || "").trim();
      if (cat) counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
  }, [notes]);

  const loadUnlinked = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/questions/unlinked");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to load unlinked questions (${res.status})`);
      }
      const list = (data.questions || []) as QuizQuestion[];
      setQuestions(list);
      setSelectedIds((prev) => {
        const valid = new Set(list.map((q) => q.id).filter(Boolean) as string[]);
        const next = new Set<string>();
        for (const id of prev) {
          if (valid.has(id)) next.add(id);
        }
        return next;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUnlinked();
  }, [loadUnlinked]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmDeleteOpen && !composerOpen && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [confirmDeleteOpen, composerOpen, busy, onClose]);

  const filteredQuestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return questions;
    return questions.filter(
      (item) =>
        item.prompt.toLowerCase().includes(q) ||
        (item.former_note_title || "").toLowerCase().includes(q) ||
        (item.former_source_doc_id || "").toLowerCase().includes(q) ||
        (item.explanation || "").toLowerCase().includes(q),
    );
  }, [questions, searchQuery]);

  const selectableNotes = useMemo(() => {
    const sorted = [...notes].sort((a, b) => a.title.localeCompare(b.title));
    const q = noteFilter.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        (n.category || "").toLowerCase().includes(q),
    );
  }, [notes, noteFilter]);

  useEffect(() => {
    if (selectableNotes.length === 0) {
      setTargetNoteId("");
    } else if (
      targetNoteId === "" ||
      !selectableNotes.some((n) => n.id === targetNoteId)
    ) {
      setTargetNoteId(selectableNotes[0].id);
    }
  }, [selectableNotes, targetNoteId]);

  const toggleOne = (id?: string) => {
    if (!id) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const q of filteredQuestions) {
        if (q.id) next.add(q.id);
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleReassign = async () => {
    if (busy || selectedIds.size === 0 || targetNoteId === "") return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/questions/unlinked/reassign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question_ids: Array.from(selectedIds),
          target_note_id: targetNoteId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to reassign questions (${res.status})`);
      }
      const targetTitle = notes.find((n) => n.id === targetNoteId)?.title || "";
      setStatusMsg(
        zh
          ? `已將 ${data.reassigned_count ?? selectedIds.size} 題重新分配至「${targetTitle}」。`
          : `Reassigned ${data.reassigned_count ?? selectedIds.size} question(s) to "${targetTitle}".`,
      );
      setSelectedIds(new Set());
      await loadUnlinked();
      onChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteSelected = async () => {
    if (busy || selectedIds.size === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/questions/unlinked/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question_ids: Array.from(selectedIds),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to delete unlinked questions (${res.status})`);
      }
      setStatusMsg(
        zh
          ? `已永久刪除 ${data.deleted_count ?? selectedIds.size} 題未連結題目。`
          : `Deleted ${data.deleted_count ?? selectedIds.size} unlinked question(s).`,
      );
      setSelectedIds(new Set());
      setConfirmDeleteOpen(false);
      await loadUnlinked();
      onChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setConfirmDeleteOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/45 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !confirmDeleteOpen && !busy) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-zinc-200 bg-zinc-50/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Unlink size={16} className="text-zinc-700 shrink-0" />
              <h3 className="text-lg font-bold font-display text-zinc-950 truncate">
                {zh ? "未連結題目隔離區" : "Unlinked Questions Pool"}
              </h3>
              <span className="px-2 py-0.5 rounded-full border border-zinc-200 bg-white text-[11px] font-mono text-zinc-700 font-semibold shrink-0">
                {questions.length} {zh ? "題" : "Qs"}
              </span>
            </div>
            <p className="text-xs text-zinc-500 mt-0.5">
              {zh
                ? "刪除或整併筆記後釋出的題目會暫存於此（保留熟練度，不混入複習排程），可批次分配至新筆記或清除。"
                : "Questions detached from removed notes stay isolated here with mastery preserved until reassigned or deleted."}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors"
            >
              <Plus size={13} />
              <span>{zh ? "新增獨立題目" : "New Standalone"}</span>
            </button>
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

        {/* Action & Reassign Toolbar */}
        {questions.length > 0 && (
          <div className="px-6 py-3 border-b border-zinc-200 bg-white space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search
                  size={14}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={zh ? "搜尋題目或原筆記名稱..." : "Search prompt or former note..."}
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-[11px] font-medium text-zinc-700 cursor-pointer"
                >
                  {zh ? "全選篩選結果" : "Select Filtered"}
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  disabled={selectedIds.size === 0}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-[11px] font-medium text-zinc-700 disabled:opacity-40 cursor-pointer"
                >
                  {zh ? `取消全選 (${selectedIds.size})` : `Clear (${selectedIds.size})`}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                value={noteFilter}
                onChange={(e) => setNoteFilter(e.target.value)}
                placeholder={zh ? "篩選目標筆記..." : "Filter target notes..."}
                className="w-40 px-2.5 py-1.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 focus:bg-white focus:border-zinc-400 focus:outline-none text-xs"
              />
              <CustomSelect
                size="sm"
                className="flex-1 min-w-[200px]"
                ariaLabel={zh ? "目標筆記" : "Target note"}
                disabled={selectableNotes.length === 0}
                value={targetNoteId === "" ? "" : String(targetNoteId)}
                onChange={(val) => setTargetNoteId(val ? Number(val) : "")}
                placeholder={zh ? "沒有符合的筆記" : "No matching notes"}
                options={selectableNotes.map((n) => ({
                  value: String(n.id),
                  label: `${n.title} (${getCategorySuffix(n.category)})`,
                }))}
              />

              <button
                type="button"
                disabled={busy || selectedIds.size === 0 || targetNoteId === ""}
                onClick={() => void handleReassign()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium disabled:opacity-40 cursor-pointer shadow-xs transition-all"
              >
                <ArrowRightLeft size={13} />
                <span>
                  {zh ? `分配至目標筆記 (${selectedIds.size})` : `Assign (${selectedIds.size})`}
                </span>
              </button>

              <button
                type="button"
                disabled={busy || selectedIds.size === 0}
                onClick={() => setConfirmDeleteOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-950 hover:text-white hover:border-zinc-950 text-zinc-700 text-xs font-medium disabled:opacity-40 cursor-pointer transition-colors"
              >
                <Trash2 size={13} />
                <span>{zh ? "永久刪除" : "Delete"}</span>
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {errorMsg && (
            <div className="px-4 py-2.5 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-800">
              {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="px-4 py-2.5 rounded-xl border border-zinc-900 bg-zinc-950 text-xs text-white">
              {statusMsg}
            </div>
          )}

          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 size={15} className="animate-spin" />
              <span>{zh ? "載入未連結題目中..." : "Loading unlinked questions..."}</span>
            </div>
          ) : filteredQuestions.length === 0 ? (
            <div className="py-16 text-center space-y-2 border border-dashed border-zinc-200 rounded-2xl bg-zinc-50/50">
              <p className="text-sm font-medium text-zinc-700">
                {questions.length === 0
                  ? zh
                    ? "目前沒有任何未連結題目。"
                    : "No unlinked questions."
                  : zh
                    ? "沒有符合搜尋條件的未連結題目。"
                    : "No unlinked questions match your search."}
              </p>
              <p className="text-xs text-zinc-400">
                {zh
                  ? "所有題目都已正確綁定在筆記庫中的筆記上。"
                  : "All questions in the bank are linked to active notes."}
              </p>
            </div>
          ) : (
            filteredQuestions.map((q, idx) => {
              const checked = Boolean(q.id && selectedIds.has(q.id));
              const diffStars =
                typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5
                  ? q.difficulty
                  : null;
              return (
                <button
                  key={q.id || `${idx}-${q.prompt.slice(0, 16)}`}
                  type="button"
                  onClick={() => toggleOne(q.id)}
                  className={`w-full text-left rounded-xl border p-4 space-y-2 transition-colors cursor-pointer ${
                    checked
                      ? "border-zinc-950 bg-zinc-50 ring-1 ring-zinc-950"
                      : "border-zinc-200 bg-white hover:border-zinc-400"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-zinc-500">
                      {checked ? (
                        <CheckSquare size={14} className="text-zinc-950" />
                      ) : (
                        <Square size={14} className="text-zinc-400" />
                      )}
                      <span className="font-sans text-zinc-800 font-semibold">
                        {getQuestionTypeLabel(q.type, lang)}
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
                      {typeof q.mastery_score === "number" && (
                        <>
                          <span>·</span>
                          <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700">
                            {zh ? `熟練 ${q.mastery_score}/5` : `Mastery ${q.mastery_score}/5`}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {q.category && (
                        <span className="px-2 py-0.5 rounded-full border border-zinc-200 bg-zinc-100 text-[11px] text-zinc-700 max-w-[140px] truncate">
                          {getCategorySuffix(q.category)}
                        </span>
                      )}
                      {(q.former_note_title || q.former_source_doc_id) && (
                        <span className="px-2 py-0.5 rounded-full border border-zinc-200 bg-zinc-50 text-[11px] text-zinc-600 max-w-xs truncate">
                          {zh ? "原屬：" : "From: "}
                          {q.former_note_title || q.former_source_doc_id}
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-sm font-medium text-zinc-950 leading-relaxed"><MathText text={q.prompt} /></p>
                </button>
              );
            })
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={zh ? "永久刪除未連結題目" : "Delete Unlinked Questions"}
        message={
          zh
            ? `確定要永久刪除已選取的 ${selectedIds.size} 題未連結題目嗎？這會清除這些題目的單題熟練度且無法復原。`
            : `Permanently delete ${selectedIds.size} selected unlinked question(s)? Mastery records for these questions will also be removed.`
        }
        confirmLabel={zh ? "確認刪除" : "Delete"}
        cancelLabel={zh ? "取消" : "Cancel"}
        destructive
        busy={busy}
        onConfirm={confirmDeleteSelected}
        onCancel={() => {
          if (!busy) setConfirmDeleteOpen(false);
        }}
      />

      {composerOpen && (
        <ManualQuestionComposer
          note={null}
          lang={lang}
          existingCategories={existingCategories}
          onCreated={() => {
            void loadUnlinked();
            onChanged();
          }}
          onClose={() => setComposerOpen(false)}
        />
      )}
    </div>
  );
}
