import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Loader2, Search, Shuffle } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { Note, QuestionMasteryItem, QuizQuestion, Task } from "../types";
import { getCategorySuffix } from "../utils/category";
import { toLocalDateStr } from "../utils/date";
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
  const [searchQuery, setSearchQuery] = useState("");
  const [stage, setStage] = useState<"setup" | "quiz">("setup");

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

  const selectionKey = selectedNoteIds.join(",");
  const loadingPool = selectedNoteIds.length > 0 && loadedKey !== selectionKey;
  const poolQuestions = selectedNoteIds.length > 0 && poolState.key === selectionKey ? poolState.questions : [];
  const poolMastery = selectedNoteIds.length > 0 && poolState.key === selectionKey ? poolState.mastery : {};
  const poolError = selectedNoteIds.length > 0 && poolState.key === selectionKey ? poolState.error : null;

  useEffect(() => {
    if (selectedNoteIds.length === 0) return;
    let cancelled = false;
    fetch("/api/quiz/pool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note_ids: selectedNoteIds }),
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
  }, [selectedNoteIds, selectionKey]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? notesWithQuestions
      : notesWithQuestions.filter(
          (n) => n.title.toLowerCase().includes(q) || n.category.toLowerCase().includes(q),
        );
    return [...list].sort((a, b) => {
      const aDue = dueNoteIds.includes(a.id) ? 0 : 1;
      const bDue = dueNoteIds.includes(b.id) ? 0 : 1;
      return aDue - bDue || a.title.localeCompare(b.title);
    });
  }, [notesWithQuestions, searchQuery, dueNoteIds]);

  const toggleNoteId = (id: number) => {
    setSelectedNoteIds((prev) => {
      const base = prev ?? selectedNoteIds;
      return base.includes(id) ? base.filter((item) => item !== id) : [...base, id];
    });
  };

  const placeholderNote: Note = useMemo(
    () =>
      notesWithQuestions[0] ?? {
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
      },
    [notesWithQuestions, zh, todayStr],
  );

  if (notesWithQuestions.length === 0) {
    return (
      <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-3">
        <Shuffle size={28} className="mx-auto text-zinc-400" />
        <h3 className="text-lg font-bold font-display text-zinc-950">
          {zh ? "綜合練習" : "Interleaved Recall"}
        </h3>
        <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
          {zh
            ? "目前尚無題目，請先於筆記庫新增或生成題目後再開始。"
            : "No notes have quiz questions yet. Add questions in Library first."}
        </p>
      </div>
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
          <span className="px-3 py-1 rounded-full border border-zinc-200 bg-zinc-50 text-xs font-mono text-zinc-600">
            {zh
              ? `${selectedNoteIds.length} 篇 · ${poolQuestions.length} 題`
              : `${selectedNoteIds.length} notes · ${poolQuestions.length} qs`}
          </span>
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
                  onClick={() => setSelectedNoteIds(notesWithQuestions.map((n) => n.id))}
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:border-zinc-900 text-xs font-medium text-zinc-800 cursor-pointer"
                >
                  {zh
                    ? `全選 (${notesWithQuestions.length})`
                    : `All (${notesWithQuestions.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedNoteIds([])}
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-xs font-medium text-zinc-500 cursor-pointer"
                >
                  {zh ? "清除" : "Clear"}
                </button>
              </div>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={zh ? "搜尋筆記標題或分類..." : "Filter notes by title or category..."}
                className="w-full pl-9 pr-4 py-2 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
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

          {loadingPool ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-10 flex items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 size={15} className="animate-spin" />
              <span>{zh ? "彙整題目池與熟練度紀錄中..." : "Loading question pool..."}</span>
            </div>
          ) : selectedNoteIds.length === 0 ? (
            <div className="bg-white rounded-2xl border border-zinc-200 p-8 text-center text-xs text-zinc-400">
              {zh ? "請至少選擇一篇筆記以載入題目池。" : "Select at least one note above."}
            </div>
          ) : (
            <QuizSetupPanel
              questions={poolQuestions}
              masteryMap={poolMastery}
              lang={lang}
              onStart={(picked) => {
                setActiveSessionQuestions(picked);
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
            onStatsChanged={onRefresh}
            onPracticeLogged={onRefresh}
            onBackToSetup={() => setStage("setup")}
            onClose={() => setStage("setup")}
          />
        </div>
      )}
    </div>
  );
}
