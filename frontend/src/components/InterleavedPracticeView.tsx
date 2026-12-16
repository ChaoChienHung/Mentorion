import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Loader2, Plus, Search, Shuffle, Unlink } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { Note, QuestionMasteryItem, QuizQuestion, Task } from "../types";
import { getCategorySuffix } from "../utils/category";
import { toLocalDateStr } from "../utils/date";
import {
  buildCategoryFilterOptions,
  matchesSelectedCategories,
  resolveSelectedCategories,
} from "../utils/category";
import { CategoryFilterDropdown } from "./CategoryFilterDropdown";
import type { CategoryOption } from "./CategoryCombobox";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { ManualQuestionComposer } from "./ManualQuestionComposer";
import { QuizPanel } from "./QuizPanel";
import { QuizSetupPanel } from "./QuizSetupPanel";

interface InterleavedPracticeViewProps {
  notes: Note[];
  tasks: Task[];
  lang: MentorionLang;
  onRefresh: () => Promise<void>;
}

export function InterleavedPracticeView({
  notes,
  tasks,
  lang,
  onRefresh,
}: InterleavedPracticeViewProps) {
  const zh = lang === "zh-Hant";
  const todayStr = toLocalDateStr();

  const notesWithQuestions = useMemo(
    () => notes.filter((n) => (n.question_ids?.length ?? 0) > 0),
    [notes],
  );

  const activeRevisionByNote = useMemo(() => {
    const map = new Map<number, Task>();
    for (const tk of tasks) {
      if (tk.is_completed || tk.is_archived || tk.type === "practice") continue;
      const existing = map.get(tk.note_id);
      if (!existing || tk.scheduled_date < existing.scheduled_date) {
        map.set(tk.note_id, tk);
      }
    }
    return map;
  }, [tasks]);

  const dueNoteIds = useMemo(() => {
    const ids: number[] = [];
    for (const n of notesWithQuestions) {
      const rev = activeRevisionByNote.get(n.id);
      if (rev && rev.scheduled_date <= todayStr) {
        ids.push(n.id);
      }
    }
    return ids;
  }, [notesWithQuestions, activeRevisionByNote, todayStr]);

  const [rawSelectedNoteIds, setSelectedNoteIds] = useState<number[] | null>(null);
  const [rawIncludeUnlinked, setIncludeUnlinked] = useState<boolean | null>(null);
  const [unlinkedQuestions, setUnlinkedQuestions] = useState<QuizQuestion[]>([]);
  const [unlinkedRefreshTick, setUnlinkedRefreshTick] = useState(0);
  const [composerOpen, setComposerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [rawNoteCategories, setRawNoteCategories] = useState<string[] | null>(null);
  const [rawUnlinkedCategories, setRawUnlinkedCategories] = useState<string[] | null>(null);
  const [stage, setStage] = useState<"setup" | "quiz">("setup");
  const [sessionTimeLimitMinutes, setSessionTimeLimitMinutes] = useState<number | null>(null);

  const unlinkedCount = unlinkedQuestions.length;

  const existingCategories = useMemo<CategoryOption[]>(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      const cat = (n.category || "").trim();
      if (cat) counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    for (const q of unlinkedQuestions) {
      const cat = (q.category || "").trim();
      if (cat) counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
  }, [notes, unlinkedQuestions]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/questions/unlinked")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setUnlinkedQuestions((data.questions || []) as QuizQuestion[]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [notes.length, unlinkedRefreshTick]);

  const [poolState, setPoolState] = useState<{
    key: string;
    questions: QuizQuestion[];
    mastery: Record<string, QuestionMasteryItem>;
    error: string | null;
  }>({ key: "", questions: [], mastery: {}, error: null });
  const [loadedKey, setLoadedKey] = useState("");
  const [activeSessionQuestions, setActiveSessionQuestions] = useState<QuizQuestion[]>([]);

  const selectedNoteIds = useMemo(() => {
    const defaultIds =
      dueNoteIds.length > 0 ? dueNoteIds : notesWithQuestions.slice(0, 3).map((n) => n.id);
    if (rawSelectedNoteIds === null) return defaultIds;
    const validIds = new Set(notesWithQuestions.map((n) => n.id));
    return rawSelectedNoteIds.filter((id) => validIds.has(id));
  }, [rawSelectedNoteIds, notesWithQuestions, dueNoteIds]);

  const noteCategoryOptions = useMemo(
    () => buildCategoryFilterOptions(notesWithQuestions, lang),
    [notesWithQuestions, lang],
  );
  const activeNoteCategories = useMemo(
    () => resolveSelectedCategories(rawNoteCategories, noteCategoryOptions),
    [rawNoteCategories, noteCategoryOptions],
  );

  const unlinkedCategoryOptions = useMemo(
    () => buildCategoryFilterOptions(unlinkedQuestions, lang),
    [unlinkedQuestions, lang],
  );
  const activeUnlinkedCategories = useMemo(
    () => resolveSelectedCategories(rawUnlinkedCategories, unlinkedCategoryOptions),
    [rawUnlinkedCategories, unlinkedCategoryOptions],
  );

  const matchedUnlinkedCount = useMemo(
    () =>
      unlinkedQuestions.filter((q) =>
        matchesSelectedCategories(q.category, activeUnlinkedCategories),
      ).length,
    [unlinkedQuestions, activeUnlinkedCategories],
  );

  const includeUnlinked =
    unlinkedCount > 0 &&
    (rawIncludeUnlinked !== null ? rawIncludeUnlinked : notesWithQuestions.length === 0);
  const hasSelection = selectedNoteIds.length > 0 || includeUnlinked;
  const selectionKey = `${selectedNoteIds.join(",")}|u:${includeUnlinked ? 1 : 0}|t:${unlinkedRefreshTick}`;
  const loadingPool = hasSelection && loadedKey !== selectionKey;
  const hasCachedPool = hasSelection && poolState.questions.length > 0;
  const showPoolSpinner = useDelayedLoading(loadingPool && !hasCachedPool);
  const rawPoolQuestions = useMemo(
    () => (hasSelection ? poolState.questions : []),
    [hasSelection, poolState.questions],
  );
  const poolQuestions = useMemo(
    () =>
      rawPoolQuestions.filter(
        (q) =>
          q.owner_note_id != null ||
          matchesSelectedCategories(q.category, activeUnlinkedCategories),
      ),
    [rawPoolQuestions, activeUnlinkedCategories],
  );
  const poolMastery = hasSelection ? poolState.mastery : {};
  const poolError = hasSelection && poolState.key === selectionKey ? poolState.error : null;

  useEffect(() => {
    if (!hasSelection) return;
    let cancelled = false;
    fetch("/api/quiz/pool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        note_ids: selectedNoteIds,
        include_unlinked: includeUnlinked,
      }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Failed to load question pool");
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setPoolState({
          key: selectionKey,
          questions: (data.questions || []) as QuizQuestion[],
          mastery: (data.mastery || {}) as Record<string, QuestionMasteryItem>,
          error: null,
        });
        setLoadedKey(selectionKey);
      })
      .catch((err) => {
        if (cancelled) return;
        setPoolState({
          key: selectionKey,
          questions: [],
          mastery: {},
          error: err instanceof Error ? err.message : String(err),
        });
        setLoadedKey(selectionKey);
      });
    return () => {
      cancelled = true;
    };
  }, [hasSelection, selectedNoteIds, includeUnlinked, selectionKey]);

  const isNoteListFiltered = activeNoteCategories !== null || searchQuery.trim().length > 0;

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = notesWithQuestions.filter((n) => {
      if (!matchesSelectedCategories(n.category, activeNoteCategories)) {
        return false;
      }
      if (!q) return true;
      return n.title.toLowerCase().includes(q) || n.category.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      const aDue = dueNoteIds.includes(a.id) ? 0 : 1;
      const bDue = dueNoteIds.includes(b.id) ? 0 : 1;
      return aDue - bDue || a.title.localeCompare(b.title);
    });
  }, [notesWithQuestions, searchQuery, activeNoteCategories, dueNoteIds]);

  const toggleNoteId = (id: number) => {
    setSelectedNoteIds((prev) => {
      const base = prev ?? selectedNoteIds;
      return base.includes(id) ? base.filter((item) => item !== id) : [...base, id];
    });
  };

  const placeholderNote: Note = useMemo(
    () => ({
      id: 0,
      title: zh ? "綜合強化練習" : "Interleaved Recall",
      content: "",
      category: "Practice",
      type: "practice",
      pattern: "C",
      created_at: "",
      first_date: todayStr,
      ease_factor: 2.5,
      interval_days: 0,
      repetitions: 0,
    }),
    [zh, todayStr],
  );

  if (notesWithQuestions.length === 0 && unlinkedCount === 0) {
    return (
      <>
        <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-4">
          <Shuffle size={28} className="mx-auto text-zinc-400" />
          <h3 className="text-lg font-bold font-display text-zinc-950">
            {zh ? "綜合練習" : "Interleaved Recall"}
          </h3>
          <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
            {zh
              ? "目前尚無題目，請先於筆記庫新增題目，或直接建立不綁筆記的獨立題目。"
              : "No quiz questions yet. Add questions in Library or create a standalone question directly."}
          </p>
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors"
          >
            <Plus size={14} />
            <span>{zh ? "新增獨立題目" : "New Standalone Q"}</span>
          </button>
        </div>
        {composerOpen && (
          <ManualQuestionComposer
            note={null}
            lang={lang}
            existingCategories={existingCategories}
            onCreated={() => {
              setUnlinkedRefreshTick((t) => t + 1);
              setIncludeUnlinked(true);
              void onRefresh();
            }}
            onClose={() => setComposerOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 text-left">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-zinc-200 p-7 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold font-display tracking-tight text-zinc-950">
              {zh ? "綜合練習" : "Interleaved Recall"}
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              {zh
                ? "跨筆記抽取當日待複習題目，混合交錯練習。"
                : "Mix eligible questions across multiple notes in one session."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-800 cursor-pointer transition-colors"
            >
              <Plus size={13} />
              <span>{zh ? "新增獨立題目" : "New Standalone Q"}</span>
            </button>
            <span className="px-3 py-1 rounded-full border border-zinc-200 bg-zinc-50 text-xs font-mono text-zinc-600">
              {zh
                ? `${selectedNoteIds.length} 篇${includeUnlinked ? " + 獨立題" : ""} · ${poolQuestions.length} 題`
                : `${selectedNoteIds.length} notes${includeUnlinked ? " + standalone" : ""} · ${poolQuestions.length} qs`}
            </span>
          </div>
        </div>
      </div>

      {stage === "setup" ? (
        <div className="space-y-5">
          {/* Multi-Note / Multi-Task Selector Card */}
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold tracking-wide text-zinc-500">
                {zh ? "選擇筆記" : "Select Notes"}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={dueNoteIds.length === 0}
                  onClick={() => setSelectedNoteIds(dueNoteIds)}
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:border-zinc-900 disabled:opacity-40 text-xs font-medium text-zinc-800 cursor-pointer"
                >
                  {zh ? `今日到期 (${dueNoteIds.length})` : `Due (${dueNoteIds.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetNotes = isNoteListFiltered ? filteredNotes : notesWithQuestions;
                    setSelectedNoteIds((prev) => {
                      if (!isNoteListFiltered) {
                        return targetNotes.map((n) => n.id);
                      }
                      const base = new Set(prev ?? selectedNoteIds);
                      for (const n of targetNotes) base.add(n.id);
                      return Array.from(base);
                    });
                    if (unlinkedCount > 0) setIncludeUnlinked(true);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:border-zinc-900 text-xs font-medium text-zinc-800 cursor-pointer"
                >
                  {isNoteListFiltered
                    ? zh
                      ? `全選篩選 (${filteredNotes.length + (unlinkedCount > 0 ? 1 : 0)})`
                      : `Select Filtered (${filteredNotes.length + (unlinkedCount > 0 ? 1 : 0)})`
                    : zh
                      ? `全選 (${notesWithQuestions.length + (unlinkedCount > 0 ? 1 : 0)})`
                      : `All (${notesWithQuestions.length + (unlinkedCount > 0 ? 1 : 0)})`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNoteIds([]);
                    setIncludeUnlinked(false);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-xs font-medium text-zinc-500 cursor-pointer"
                >
                  {zh ? "清除" : "Clear"}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <CategoryFilterDropdown
                options={noteCategoryOptions}
                selectedKeys={activeNoteCategories}
                onChange={setRawNoteCategories}
                allLabel={zh ? "筆記分類" : "Note Category"}
                lang={lang}
              />
              <div className="relative flex-1 min-w-[200px]">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={zh ? "搜尋筆記標題或分類..." : "Filter notes by title or category..."}
                  className="w-full h-[38px] pl-9 pr-4 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
              {unlinkedCount > 0 && (
                <div
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors flex flex-col justify-between ${
                    includeUnlinked
                      ? "border-zinc-950 bg-zinc-950 text-white"
                      : "border-zinc-200 bg-zinc-50/70 hover:border-zinc-400 text-zinc-900"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setIncludeUnlinked(!includeUnlinked)}
                    className="w-full text-left flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-semibold flex items-center gap-1.5 truncate">
                        <Unlink size={12} className="shrink-0" />
                        <span>{zh ? "未連結／獨立題目" : "Standalone / Unlinked"}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                        <span className={includeUnlinked ? "text-zinc-300" : "text-zinc-500"}>
                          {includeUnlinked && activeUnlinkedCategories !== null
                            ? `${matchedUnlinkedCount} / ${unlinkedCount} ${zh ? "題" : "qs"}`
                            : `${unlinkedCount} ${zh ? "題" : "qs"}`}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded ${
                            includeUnlinked ? "bg-white/15 text-white" : "bg-zinc-100 text-zinc-700"
                          }`}
                        >
                          SM-2
                        </span>
                      </div>
                    </div>
                    <div
                      className={`w-4 h-4 rounded flex items-center justify-center shrink-0 mt-0.5 border ${
                        includeUnlinked
                          ? "bg-white text-zinc-950 border-white"
                          : "border-zinc-300 bg-white"
                      }`}
                    >
                      {includeUnlinked && <Check size={11} strokeWidth={2.5} />}
                    </div>
                  </button>

                  {includeUnlinked && unlinkedCategoryOptions.length > 0 && (
                    <div className="mt-2.5 pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-zinc-300 font-medium shrink-0">
                        {zh ? "篩選分類" : "Categories"}
                      </span>
                      <CategoryFilterDropdown
                        variant="on-dark"
                        size="sm"
                        options={unlinkedCategoryOptions}
                        selectedKeys={activeUnlinkedCategories}
                        onChange={setRawUnlinkedCategories}
                        allLabel={zh ? "全部分類" : "All Categories"}
                        lang={lang}
                      />
                    </div>
                  )}
                </div>
              )}
              {filteredNotes.map((note) => {
                const picked = selectedNoteIds.includes(note.id);
                const rev = activeRevisionByNote.get(note.id);
                const isDue = Boolean(rev && rev.scheduled_date <= todayStr);
                const effPattern = rev ? note.pattern : "C";
                const patternBadge =
                  effPattern === "A"
                    ? "2ⁿ"
                    : effPattern === "B"
                      ? "3ⁿ"
                      : "SM-2";
                const qCount = note.question_ids?.length ?? 0;

                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => toggleNoteId(note.id)}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                      picked
                        ? "border-zinc-950 bg-zinc-950 text-white"
                        : "border-zinc-200 bg-white hover:border-zinc-400 text-zinc-900"
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-semibold truncate">{note.title}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                        <span className={picked ? "text-zinc-300" : "text-zinc-500"} title={note.category}>
                          {getCategorySuffix(note.category)} · {qCount} {zh ? "題" : "qs"}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded ${
                            picked
                              ? "bg-white/15 text-white"
                              : "bg-zinc-100 text-zinc-700"
                          }`}
                        >
                          {patternBadge}
                        </span>
                        {rev && (
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              isDue
                                ? picked
                                  ? "bg-white text-zinc-950 font-semibold"
                                  : "bg-zinc-950 text-white"
                                : picked
                                  ? "bg-white/10 text-zinc-200"
                                  : "bg-zinc-100 text-zinc-500"
                            }`}
                          >
                            {isDue
                              ? zh
                                ? "今日到期"
                                : "Due"
                              : rev.scheduled_date}
                          </span>
                        )}
                      </div>
                    </div>
                    <div
                      className={`w-4 h-4 rounded flex items-center justify-center shrink-0 mt-0.5 border ${
                        picked
                          ? "bg-white text-zinc-950 border-white"
                          : "border-zinc-300 bg-zinc-50"
                      }`}
                    >
                      {picked && <Check size={11} strokeWidth={2.5} />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {poolError && (
            <div className="px-4 py-3 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-700">
              {poolError}
            </div>
          )}

          {!hasSelection ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-8 text-center text-xs text-zinc-400">
              {zh ? "請至少選擇一篇筆記或未連結題目池。" : "Select at least one note or standalone pool above."}
            </div>
          ) : loadingPool && !hasCachedPool ? (
            showPoolSpinner ? (
              <div className="bg-white rounded-2xl border border-zinc-200 p-10 flex items-center justify-center gap-2 text-xs text-zinc-500">
                <Loader2 size={15} className="animate-spin" />
                <span>{zh ? "彙整題目池與熟練度紀錄中..." : "Loading question pool..."}</span>
              </div>
            ) : null
          ) : (
            <QuizSetupPanel
              questions={poolQuestions}
              masteryMap={poolMastery}
              lang={lang}
              onStart={(picked, opts) => {
                setActiveSessionQuestions(picked);
                setSessionTimeLimitMinutes(opts?.timeLimitMinutes ?? null);
                setStage("quiz");
              }}
            />
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-zinc-200 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-200">
            <button
              type="button"
              onClick={() => setStage("setup")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
            >
              <ArrowLeft size={13} />
              <span>{zh ? "返回綜合練習設定" : "Back to Interleaved Setup"}</span>
            </button>
            <span className="text-xs font-mono text-zinc-400">
              {zh
                ? `跨 ${selectedNoteIds.length} 篇筆記 · 本次共 ${activeSessionQuestions.length} 題`
                : `${selectedNoteIds.length} notes · ${activeSessionQuestions.length} questions`}
            </span>
          </div>

          <QuizPanel
            note={placeholderNote}
            lang={lang}
            initialQuestions={activeSessionQuestions}
            standalone={false}
            isInterleaved
            mode="practice"
            timeLimitMinutes={sessionTimeLimitMinutes}
            collapseQuestionsOnSubmit
            onStatsChanged={onRefresh}
            onPracticeLogged={onRefresh}
            onBackToSetup={() => setStage("setup")}
            onClose={() => setStage("setup")}
          />
        </div>
      )}

      {composerOpen && (
        <ManualQuestionComposer
          note={null}
          lang={lang}
          existingCategories={existingCategories}
          onCreated={() => {
            setUnlinkedRefreshTick((t) => t + 1);
            setIncludeUnlinked(true);
            void onRefresh();
          }}
          onClose={() => setComposerOpen(false)}
        />
      )}
    </div>
  );
}
