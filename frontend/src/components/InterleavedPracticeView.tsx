import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Loader2, Search, Shuffle, Unlink } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { Note, QuestionMasteryItem, QuizQuestion, Task } from "../types";
import { toLocalDateStr } from "../utils/date";
import {
  buildTagFilterOptions,
  matchesSelectedTags,
  resolveSelectedTags,
  tagSearchText,
  tagText,
} from "../utils/tags";
import { TagFilterDropdown } from "./TagFilterDropdown";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { FullscreenButton } from "./FullscreenButton";
import { useQuizLayout } from "../hooks/useQuizLayout";
import { QuizPanel } from "./QuizPanel";
import { useBackLayer } from "../hooks/useBackLayer";
import { PhoneSheet } from "./PhoneSheet";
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
  const { phone, fullscreen, setFullscreen } = useQuizLayout();
  // Phones show the chosen notes as one line; the list opens on demand.
  const [picking, setPicking] = useState(false);
  const todayStr = toLocalDateStr();

  const notesWithQuestions = useMemo(
    () => notes.filter((n) => n.status !== "archived" && (n.question_ids?.length ?? 0) > 0),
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
  const [searchQuery, setSearchQuery] = useState("");
  const [rawNoteTags, setRawNoteTags] = useState<string[] | null>(null);
  const [rawUnlinkedTags, setRawUnlinkedTags] = useState<string[] | null>(null);
  const [stage, setStage] = useState<"setup" | "quiz">("setup");
  const [sessionTimeLimitMinutes, setSessionTimeLimitMinutes] = useState<number | null>(null);

  const unlinkedCount = unlinkedQuestions.length;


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
  }, [notes.length]);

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

  const noteTagOptions = useMemo(
    () => buildTagFilterOptions(notesWithQuestions),
    [notesWithQuestions],
  );
  const activeNoteTags = useMemo(
    () => resolveSelectedTags(rawNoteTags, noteTagOptions),
    [rawNoteTags, noteTagOptions],
  );

  const unlinkedTagOptions = useMemo(
    () => buildTagFilterOptions(unlinkedQuestions),
    [unlinkedQuestions],
  );
  const activeUnlinkedTags = useMemo(
    () => resolveSelectedTags(rawUnlinkedTags, unlinkedTagOptions),
    [rawUnlinkedTags, unlinkedTagOptions],
  );

  const matchedUnlinkedCount = useMemo(
    () =>
      unlinkedQuestions.filter((q) =>
        matchesSelectedTags(q.tags, activeUnlinkedTags),
      ).length,
    [unlinkedQuestions, activeUnlinkedTags],
  );

  const includeUnlinked =
    unlinkedCount > 0 &&
    (rawIncludeUnlinked !== null ? rawIncludeUnlinked : notesWithQuestions.length === 0);
  const hasSelection = selectedNoteIds.length > 0 || includeUnlinked;
  const selectionKey = `${selectedNoteIds.join(",")}|u:${includeUnlinked ? 1 : 0}`;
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
          matchesSelectedTags(q.tags, activeUnlinkedTags),
      ),
    [rawPoolQuestions, activeUnlinkedTags],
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

  useBackLayer(stage === "quiz", () => setStage("setup"));

  const isNoteListFiltered = activeNoteTags !== null || searchQuery.trim().length > 0;

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = notesWithQuestions.filter((n) => {
      if (!matchesSelectedTags(n.tags, activeNoteTags)) {
        return false;
      }
      if (!q) return true;
      return n.title.toLowerCase().includes(q) || tagSearchText(n.tags, lang).includes(q);
    });
    return [...list].sort((a, b) => {
      const aDue = dueNoteIds.includes(a.id) ? 0 : 1;
      const bDue = dueNoteIds.includes(b.id) ? 0 : 1;
      return aDue - bDue || a.title.localeCompare(b.title);
    });
  }, [notesWithQuestions, searchQuery, activeNoteTags, dueNoteIds, lang]);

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
      tags: [],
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
      <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-4">
        <Shuffle size={28} className="mx-auto text-zinc-400" />
        <h3 className="text-lg font-bold font-display text-zinc-950">
          {zh ? "綜合練習" : "Interleaved Recall"}
        </h3>
        <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
          {zh
            ? "目前尚無題目，請先到「題庫」新增題目，或在筆記庫為筆記出題。"
            : "No quiz questions yet. Add questions in the Question Bank or from a note in the Library."}
        </p>
      </div>
    );
  }

  const notePicker = (
    <>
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
              <TagFilterDropdown
                options={noteTagOptions}
                selectedKeys={activeNoteTags}
                onChange={setRawNoteTags}
                allLabel={zh ? "筆記標籤" : "Note Tags"}
                lang={lang}
              />
              <div className="relative flex-1 min-w-[200px]">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={zh ? "搜尋筆記標題或標籤..." : "Filter notes by title or tag..."}
                  className="w-full h-[38px] pl-9 pr-4 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 md:max-h-72 md:overflow-y-auto md:pr-1">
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
                          {includeUnlinked && activeUnlinkedTags !== null
                            ? `${matchedUnlinkedCount} / ${unlinkedCount} ${zh ? "題" : "qs"}`
                            : `${unlinkedCount} ${zh ? "題" : "qs"}`}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded ${
                            includeUnlinked ? "bg-white/15 text-white" : "bg-zinc-100 text-zinc-700"
                          }`}
                        >
                          FSRS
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

                  {includeUnlinked && unlinkedTagOptions.length > 0 && (
                    <div className="mt-2.5 pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-zinc-300 font-medium shrink-0">
                        {zh ? "篩選標籤" : "Tags"}
                      </span>
                      <TagFilterDropdown
                        variant="on-dark"
                        size="sm"
                        options={unlinkedTagOptions}
                        selectedKeys={activeUnlinkedTags}
                        onChange={setRawUnlinkedTags}
                        allLabel={zh ? "全部標籤" : "All Tags"}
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
                      : "FSRS";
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
                        <span className={picked ? "text-zinc-300" : "text-zinc-500"}>
                          {tagText(note.tags, lang)}{note.tags.length > 0 && " · "}{qCount} {zh ? "題" : "qs"}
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
    </>
  );

  return (
    <div className="max-w-4xl mx-auto space-y-6 text-left">
      {/* Header */}
      <div className="phone-plain bg-white rounded-2xl border border-zinc-200 p-7 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold font-display tracking-tight text-zinc-950">
              {zh ? "綜合練習" : "Interleaved Recall"}
            </h2>
            <p className="max-md:hidden text-xs text-zinc-500 mt-1">
              {zh
                ? "跨筆記抽取當日待複習題目，混合交錯練習。"
                : "Mix eligible questions across multiple notes in one session."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="max-md:hidden px-3 py-1 rounded-full border border-zinc-200 bg-zinc-50 text-xs font-mono text-zinc-600">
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
          {phone && (
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="flex min-h-14 w-full items-center gap-3 border-y border-zinc-200 py-3 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-zinc-950">
                  {zh
                    ? `${selectedNoteIds.length} 篇筆記${includeUnlinked ? "＋獨立題" : ""} · ${poolQuestions.length} 題`
                    : `${selectedNoteIds.length} notes${includeUnlinked ? " + standalone" : ""} · ${poolQuestions.length} questions`}
                </span>
                <span className="mt-0.5 block truncate text-xs text-zinc-500">
                  {notesWithQuestions
                    .filter((n) => selectedNoteIds.includes(n.id))
                    .slice(0, 3)
                    .map((n) => n.title)
                    .join(zh ? "、" : ", ") || (zh ? "選擇要練習的筆記" : "Choose the notes to practise")}
                </span>
              </span>
              <span className="shrink-0 text-sm font-medium text-zinc-900 underline underline-offset-4">{zh ? "更改" : "Change"}</span>
            </button>
          )}
          <PhoneSheet
            open={phone && picking}
            onClose={() => setPicking(false)}
            title={zh ? "選擇筆記" : "Choose notes"}
            lang={lang}
            footer={
              <button type="button" onClick={() => setPicking(false)} className="min-h-11 w-full rounded-xl bg-zinc-950 text-sm font-medium text-white">
                {zh ? `用這 ${poolQuestions.length} 題` : `Use these ${poolQuestions.length}`}
              </button>
            }
          >
            <div className="space-y-4">{notePicker}</div>
          </PhoneSheet>
          {!phone && <div className="bg-white rounded-2xl border border-zinc-200 p-6 space-y-4">{notePicker}</div>}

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
        <div className={`${fullscreen ? "fixed inset-0 z-[60] overflow-y-auto bg-white px-4 pb-4 max-md:pt-[env(safe-area-inset-top)] sm:px-[max(1.5rem,calc(50vw-28rem))] md:py-6" : "bg-white rounded-2xl border border-zinc-200 p-6"} space-y-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2 max-md:mb-0 md:pb-3 md:border-b border-zinc-200">
            <button
              type="button"
              onClick={() => setStage("setup")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer max-md:min-h-11"
            >
              <ArrowLeft size={13} />
              <span>{zh ? "返回綜合練習設定" : "Back to Interleaved Setup"}</span>
            </button>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-zinc-400">
                {zh
                  ? `跨 ${selectedNoteIds.length} 篇筆記 · 本次共 ${activeSessionQuestions.length} 題`
                  : `${selectedNoteIds.length} notes · ${activeSessionQuestions.length} questions`}
              </span>
              <FullscreenButton fullscreen={fullscreen} onChange={setFullscreen} lang={lang} />
            </div>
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

    </div>
  );
}
