import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ChevronDown,
  Download,
  Link2,
  ListChecks,
  Loader2,
  Pencil,
  Play,
  Plus,
  Search,
  Tag,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import type { MentorionLang } from "../i18n";
import type {
  Note,
  QuestionBankEntry,
  QuestionBankInitialFilter,
  QuestionBankLinkFilter,
  QuestionBankListResponse,
  QuestionBankMasteryFilter,
  QuestionBankSort,
  QuestionBankStatusFilter,
  QuestionMasteryItem,
  QuizQuestion,
  ReviewStatus,
} from "../types";
import { useActionNotify } from "../hooks/useActionNotify";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { readApiError } from "../utils/apiError";
import { tagLabel, tagText, UNTAGGED_KEY } from "../utils/tags";
import { toLocalDateStr } from "../utils/date";
import { getMasteryDotMeta, getQuestionTypeLabel } from "../utils/questionMeta";
import { CopyIdButton } from "./CopyIdButton";
import { TagPicker } from "./TagPicker";
import { TagFilterDropdown } from "./TagFilterDropdown";
import { CustomSelect } from "./CustomSelect";
import { ManualQuestionComposer } from "./ManualQuestionComposer";
import { MathText } from "./MathText";
import { ModalShell } from "./ModalShell";
import { QuestionContentViewer } from "./QuestionContentViewer";
import { QuestionLinkPickerModal, type LinkMode } from "./QuestionLinkPickerModal";
import { FullscreenButton } from "./FullscreenButton";
import { useQuizLayout } from "../hooks/useQuizLayout";
import { useBackLayer } from "../hooks/useBackLayer";
import { FilterRow, FilterSheetFooter, PhoneListHeader } from "./PhoneListHeader";
import { PhoneSheet } from "./PhoneSheet";
import { QuizPanel } from "./QuizPanel";
import { QuizSetupPanel } from "./QuizSetupPanel";

interface QuestionBankViewProps {
  notes: Note[];
  lang: MentorionLang;
  initialFilter?: QuestionBankInitialFilter | null;
  onRefresh: () => Promise<void>;
}

interface Filters {
  tags: string[] | null;
  noteId: string;
  link: QuestionBankLinkFilter;
  type: string;
  mastery: QuestionBankMasteryFilter;
  status: QuestionBankStatusFilter;
  sort: QuestionBankSort;
}

const DEFAULT_FILTERS: Filters = {
  tags: null,
  noteId: "",
  link: "all",
  type: "",
  mastery: "all",
  status: "active",
  sort: "newest",
};

// Rows mount in pages: rendering the whole bank (~1k rows) at once froze the page.
const PAGE_SIZE = 10;

type PendingAction =
  | { kind: "links"; ids: string[]; initial: number[]; batch: boolean }
  | { kind: "tags"; ids: string[] }
  | { kind: "delete"; ids: string[] }
  | null;

function buildQuery(filters: Filters, search: string): string {
  const params = new URLSearchParams();
  for (const c of filters.tags ?? []) params.append("tag", c);
  if (filters.noteId) params.append("note_id", filters.noteId);
  if (filters.link !== "all") params.set("link", filters.link);
  if (filters.type) params.append("type", filters.type);
  if (filters.mastery !== "all") params.set("mastery", filters.mastery);
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.sort !== "newest") params.set("sort", filters.sort);
  if (search.trim()) params.set("q", search.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

async function postJson(url: string, body: unknown, method = "POST") {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(readApiError(data, `Request failed (${res.status})`).message);
  return data;
}

export function QuestionBankView({ notes, lang, initialFilter, onRefresh }: QuestionBankViewProps) {
  const zh = lang === "zh-Hant";
  const { phone, fullscreen, setFullscreen } = useQuizLayout();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const { notifySuccess, notifyError } = useActionNotify();

  const [filters, setFilters] = useState<Filters>(() => ({
    ...DEFAULT_FILTERS,
    link: initialFilter?.link ?? "all",
    noteId: initialFilter?.noteId ? String(initialFilter.noteId) : "",
  }));
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<QuestionBankListResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [composer, setComposer] = useState<{ editing: QuizQuestion | null } | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [batchTags, setBatchTags] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [practice, setPractice] = useState<{
    stage: "setup" | "quiz";
    questions: QuizQuestion[];
    mastery: Record<string, QuestionMasteryItem>;
    session: QuizQuestion[];
    timeLimit: number | null;
  } | null>(null);
  useBackLayer(practice !== null, () =>
    setPractice((p) => (p?.stage === "quiz" ? { ...p, stage: "setup" } : null)),
  );
  const [practiceLoading, setPracticeLoading] = useState(false);
  const [renderWindow, setRenderWindow] = useState<{ key: string; count: number }>({ key: "", count: PAGE_SIZE });
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Debounce free-text search so typing does not refetch per keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const queryKey = `${buildQuery(filters, search)}#${reloadTick}`;
  const loading = loadedKey !== queryKey;
  const showSpinner = useDelayedLoading(loading && data === null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/questions${buildQuery(filters, search)}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(readApiError(body, `Failed to load questions (${res.status})`).message);
        return body as QuestionBankListResponse;
      })
      .then((body) => {
        if (cancelled) return;
        setData(body);
        setError(null);
        setLoadedKey(queryKey);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoadedKey(queryKey);
      });
    return () => {
      cancelled = true;
    };
  }, [filters, search, queryKey]);

  const reload = useCallback(() => setReloadTick((t) => t + 1), []);
  const afterMutation = useCallback(async () => {
    reload();
    await onRefresh();
  }, [reload, onRefresh]);

  const items = useMemo(() => data?.items ?? [], [data]);
  const visibleIds = useMemo(() => items.map((e) => e.question.id).filter(Boolean) as string[], [items]);
  // Reset to the first page whenever the result set changes (filters, search, reload).
  const renderCount = renderWindow.key === loadedKey ? renderWindow.count : PAGE_SIZE;
  const renderedItems = useMemo(() => items.slice(0, renderCount), [items, renderCount]);
  const hasMore = renderCount < items.length;
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setRenderWindow({ key: loadedKey ?? "", count: renderCount + PAGE_SIZE });
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, renderCount, loadedKey]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  const selectedIds = useMemo(() => [...selected], [selected]);

  const tagOptions = useMemo(
    () => (data?.facets.tags ?? []).map((t) => ({ key: t.value, count: t.count })),
    [data],
  );

  const noteOptions = useMemo(
    () => [
      { value: "", label: zh ? "全部筆記" : "All notes" },
      ...(data?.facets.notes ?? []).map((n) => ({ value: String(n.id), label: `${n.title} (${n.count})` })),
    ],
    [data, zh],
  );
  const typeOptions = useMemo(
    () => [
      { value: "", label: zh ? "全部題型" : "All types" },
      ...(data?.facets.types ?? []).map((t) => ({
        value: t.value,
        label: `${getQuestionTypeLabel(t.value, lang)} (${t.count})`,
      })),
    ],
    [data, zh, lang],
  );
  const linkOptions = [
    { value: "all", label: zh ? "全部連結狀態" : "Any link state" },
    { value: "linked", label: zh ? "已連結筆記" : "Linked" },
    {
      value: "unlinked",
      label: zh ? `未連結 (${data?.facets.unlinked_count ?? 0})` : `Unlinked (${data?.facets.unlinked_count ?? 0})`,
    },
  ];
  const masteryOptions = [
    { value: "all", label: zh ? "全部熟練度" : "Any mastery" },
    { value: "unseen", label: zh ? "未練過" : "Unseen" },
    { value: "weak", label: zh ? "不熟 (1–2)" : "Weak (1–2)" },
    { value: "fair", label: zh ? "模糊 (3)" : "Fair (3)" },
    { value: "mastered", label: zh ? "精熟 (4–5)" : "Mastered (4–5)" },
    { value: "learned", label: zh ? "已熟練 (6)" : "Learned (6)" },
  ];
  const archivedCount = data?.facets.archived_count ?? 0;
  const statusOptions = [
    { value: "active", label: zh ? "複習中" : "In review" },
    { value: "archived", label: zh ? `封存 (${archivedCount})` : `Archived (${archivedCount})` },
    { value: "all", label: zh ? "全部狀態" : "Any status" },
  ];
  const sortOptions = [
    { value: "newest", label: zh ? "最新建立" : "Newest" },
    { value: "oldest", label: zh ? "最早建立" : "Oldest" },
    { value: "mastery_asc", label: zh ? "熟練度低→高" : "Mastery ↑" },
    { value: "mastery_desc", label: zh ? "熟練度高→低" : "Mastery ↓" },
  ];
  const filtersActive =
    JSON.stringify(filters) !== JSON.stringify({ ...DEFAULT_FILTERS, sort: filters.sort }) || search.trim() !== "";

  const patchFilters = (patch: Partial<Filters>) => setFilters((prev) => ({ ...prev, ...patch }));

  // Stable row handlers so memoized rows skip re-rendering when another row changes.
  const toggleSelected = useCallback(
    (id: string) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  const toggleExpanded = useCallback(
    (id: string) =>
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  const editQuestion = useCallback((entry: QuestionBankEntry) => setComposer({ editing: entry.question }), []);
  const editLinks = useCallback(
    (entry: QuestionBankEntry) =>
      entry.question.id &&
      setPending({
        kind: "links",
        ids: [entry.question.id],
        initial: entry.linked_notes.map((n) => n.id),
        batch: false,
      }),
    [],
  );
  const deleteQuestion = useCallback(
    (entry: QuestionBankEntry) => entry.question.id && setPending({ kind: "delete", ids: [entry.question.id] }),
    [],
  );
  const filterByNote = useCallback(
    (noteId: number) => setFilters((prev) => ({ ...prev, noteId: String(noteId), link: "all" })),
    [],
  );
  const toggleSelectVisible = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) for (const id of visibleIds) next.delete(id);
      else for (const id of visibleIds) next.add(id);
      return next;
    });

  const runAction = async (fn: () => Promise<string>) => {
    setSaving(true);
    try {
      const msg = await fn();
      notifySuccess(msg);
      setPending(null);
      // Edited questions may leave the current filter; start the next batch from a clean slate.
      setSelected(new Set());
      await afterMutation();
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const submitLinks = (ids: string[], noteIds: number[], mode: LinkMode) =>
    runAction(async () => {
      const res = await postJson("/api/questions/batch/update", {
        question_ids: ids,
        note_ids: noteIds,
        link_mode: mode,
      });
      return zh ? `已更新 ${res.updated_count} 題的筆記連結` : `Updated links on ${res.updated_count} question(s)`;
    });

  const submitTags = (ids: string[], tags: string[]) =>
    runAction(async () => {
      const res = await postJson("/api/questions/batch/update", { question_ids: ids, tags });
      const skipped = res.tags_skipped_count ?? 0;
      const changed = res.updated_count - skipped;
      if (zh) return `已更新 ${changed} 題的標籤${skipped ? `；${skipped} 題有連結筆記，標籤跟著筆記，未更改` : ""}`;
      return `Updated tags on ${changed} question(s)${skipped ? `; ${skipped} linked question(s) follow their note` : ""}`;
    });

  const submitStatus = (ids: string[], status: ReviewStatus) =>
    runAction(async () => {
      const res = await postJson("/api/questions/batch/status", { question_ids: ids, status });
      return status === "archived"
        ? zh
          ? `已封存 ${res.updated_count} 題（不進題目池，熟練度保留）`
          : `Archived ${res.updated_count} question(s); mastery kept`
        : zh
          ? `已將 ${res.updated_count} 題改回複習中`
          : `Moved ${res.updated_count} question(s) back to review`;
    });

  // Rows are memoized: keep the callback stable and call the latest submitStatus through a ref.
  const submitStatusRef = useRef(submitStatus);
  useEffect(() => {
    submitStatusRef.current = submitStatus;
  });
  const toggleArchive = useCallback((entry: QuestionBankEntry) => {
    if (!entry.question.id) return;
    void submitStatusRef.current([entry.question.id], entry.question.status === "archived" ? "active" : "archived");
  }, []);
  const submitDelete = (ids: string[]) =>
    runAction(async () => {
      const res = await postJson("/api/questions/batch/delete", { question_ids: ids });
      return zh ? `已刪除 ${res.deleted_count} 題` : `Deleted ${res.deleted_count} question(s)`;
    });

  const startPractice = async (ids: string[]) => {
    if (ids.length === 0) return;
    setPracticeLoading(true);
    try {
      const body = await postJson("/api/quiz/pool", { question_ids: ids });
      setPractice({
        stage: "setup",
        questions: (body.questions || []) as QuizQuestion[],
        mastery: (body.mastery || {}) as Record<string, QuestionMasteryItem>,
        session: [],
        timeLimit: null,
      });
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setPracticeLoading(false);
    }
  };

  const practiceNote: Note = useMemo(
    () => ({
      id: 0,
      title: zh ? "題庫練習" : "Question Bank Practice",
      content: "",
      tags: [],
      type: "practice",
      pattern: "C",
      created_at: "",
      first_date: toLocalDateStr(),
      ease_factor: 2.5,
      interval_days: 0,
      repetitions: 0,
    }),
    [zh],
  );

  if (practice) {
    return (
      <div className="max-w-4xl mx-auto space-y-5 text-left">
        <div className={`${fullscreen && practice.stage === "quiz" ? "fixed inset-0 z-[60] overflow-y-auto bg-white px-4 pb-4 max-md:pt-[env(safe-area-inset-top)] sm:px-[max(1.5rem,calc(50vw-28rem))] md:py-6" : "phone-plain bg-white rounded-2xl border border-zinc-200 p-5 sm:p-6"} space-y-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2 max-md:mb-0 md:pb-3 md:border-b border-zinc-200">
            <button
              type="button"
              onClick={() =>
                practice.stage === "quiz" ? setPractice({ ...practice, stage: "setup" }) : setPractice(null)
              }
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer max-md:min-h-11"
            >
              <ArrowLeft size={13} />
              <span>
                {practice.stage === "quiz" ? (zh ? "返回練習設定" : "Back to setup") : zh ? "返回題庫" : "Back to bank"}
              </span>
            </button>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-zinc-400">
                {zh ? `已選 ${practice.questions.length} 題` : `${practice.questions.length} selected`}
              </span>
              {practice.stage === "quiz" && <FullscreenButton fullscreen={fullscreen} onChange={setFullscreen} lang={lang} />}
            </div>
          </div>
          {practice.stage === "setup" ? (
            <QuizSetupPanel
              questions={practice.questions}
              masteryMap={practice.mastery}
              lang={lang}
              onCancel={() => setPractice(null)}
              onStart={(picked, opts) =>
                setPractice({ ...practice, stage: "quiz", session: picked, timeLimit: opts?.timeLimitMinutes ?? null })
              }
            />
          ) : (
            <QuizPanel
              note={practiceNote}
              lang={lang}
              initialQuestions={practice.session}
              standalone={false}
              isInterleaved
              mode="practice"
              timeLimitMinutes={practice.timeLimit}
              collapseQuestionsOnSubmit
              onStatsChanged={afterMutation}
              onPracticeLogged={afterMutation}
              onBackToSetup={() => setPractice({ ...practice, stage: "setup" })}
              onClose={() => setPractice(null)}
            />
          )}
        </div>
      </div>
    );
  }

  const filterControls: [string, React.ReactNode][] = [
    [
      zh ? "標籤" : "Tags",
            <TagFilterDropdown
              options={tagOptions}
              selectedKeys={filters.tags}
              onChange={(next) => patchFilters({ tags: next && next.length > 0 ? next : null })}
              allLabel={zh ? "全部標籤" : "All tags"}
              lang={lang}
              className="w-full"
            />,
    ],
    [
      zh ? "筆記" : "Note",
            <CustomSelect
              value={filters.noteId}
              options={noteOptions}
              onChange={(v) => patchFilters({ noteId: v, link: v ? "all" : filters.link })}
              ariaLabel={zh ? "依筆記篩選" : "Filter by note"}
              size="sm"
            />,
    ],
    [
      zh ? "連結" : "Links",
            <CustomSelect
              value={filters.link}
              options={linkOptions}
              onChange={(v) => patchFilters({ link: v as QuestionBankLinkFilter, noteId: v === "unlinked" ? "" : filters.noteId })}
              ariaLabel={zh ? "連結狀態" : "Link state"}
              size="sm"
            />,
    ],
    [
      zh ? "題型" : "Type",
            <CustomSelect
              value={filters.type}
              options={typeOptions}
              onChange={(v) => patchFilters({ type: v })}
              ariaLabel={zh ? "題型" : "Type"}
              size="sm"
            />,
    ],
    [
      zh ? "熟練度" : "Mastery",
            <CustomSelect
              value={filters.mastery}
              options={masteryOptions}
              onChange={(v) => patchFilters({ mastery: v as QuestionBankMasteryFilter })}
              ariaLabel={zh ? "熟練度" : "Mastery"}
              size="sm"
            />,
    ],
    [
      zh ? "狀態" : "Status",
            <CustomSelect
              value={filters.status}
              options={statusOptions}
              onChange={(v) => patchFilters({ status: v as QuestionBankStatusFilter })}
              ariaLabel={zh ? "複習狀態" : "Review status"}
              size="sm"
            />,
    ],
    [
      zh ? "排序" : "Sort",
            <CustomSelect
              value={filters.sort}
              options={sortOptions}
              onChange={(v) => patchFilters({ sort: v as QuestionBankSort })}
              ariaLabel={zh ? "排序" : "Sort"}
              size="sm"
            />,
    ],
  ];
  const appliedFilters = (Object.keys(DEFAULT_FILTERS) as (keyof Filters)[]).filter(
    (key) => filters[key] !== DEFAULT_FILTERS[key],
  ).length;

  return (
    <div className={`max-w-5xl mx-auto max-md:space-y-0 space-y-5 text-left md:pb-6 ${phone && selected.size > 0 ? "pb-20" : ""}`}>
      {phone ? (
        <>
          <PhoneListHeader
            lang={lang}
            title={zh ? "題庫" : "Question Bank"}
            actions={
              <>
                <button
                  type="button"
                  aria-pressed={selecting}
                  onClick={() => {
                    setSelecting(!selecting);
                    setSelected(new Set());
                    setExpanded(new Set());
                  }}
                  className="min-h-11 px-3 text-sm font-medium text-zinc-900"
                >
                  {selecting ? (zh ? "完成" : "Done") : zh ? "選取" : "Select"}
                </button>
                <button
                  type="button"
                  onClick={() => setComposer({ editing: null })}
                  aria-label={zh ? "新增題目" : "New question"}
                  className="-mr-2 p-3 text-zinc-900"
                >
                  <Plus size={22} />
                </button>
              </>
            }
            search={searchInput}
            onSearch={setSearchInput}
            placeholder={zh ? "搜尋題目" : "Search questions"}
            filterCount={appliedFilters}
            onOpenFilters={() => setFiltersOpen(true)}
            count={zh ? `${data?.count ?? 0} 題` : `${data?.count ?? 0} questions`}
            countAction={
              selecting && (
                <button type="button" onClick={toggleSelectVisible} className="min-h-9 text-sm font-medium text-zinc-900">
                  {allVisibleSelected ? (zh ? "取消全選" : "Clear all") : zh ? "全選" : "Select all"}
                </button>
              )
            }
          />
          <PhoneSheet
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            title={zh ? "篩選與排序" : "Filter and sort"}
            lang={lang}
            footer={
              <FilterSheetFooter
                lang={lang}
                onClear={() => setFilters(DEFAULT_FILTERS)}
                onDone={() => setFiltersOpen(false)}
                resultLabel={zh ? `看 ${data?.count ?? 0} 題` : `Show ${data?.count ?? 0}`}
              />
            }
          >
            {filterControls.map(([label, control]) => (
              <FilterRow key={label} label={label}>
                {control}
              </FilterRow>
            ))}
            <div className="mt-2 flex items-center justify-between border-t border-zinc-200 pt-3 text-sm">
              <span className="text-zinc-500">{zh ? "匯出整個題庫" : "Export the whole bank"}</span>
              <ExportMenu lang={lang} />
            </div>
          </PhoneSheet>
        </>
      ) : (
        <>
      {/* Header */}
      <div className="bg-white rounded-2xl border border-zinc-200 p-6 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold font-display tracking-tight text-zinc-950">
              {zh ? "題庫" : "Question Bank"}
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              {zh
                ? "統一管理所有題目：編輯內容、改標籤與筆記連結、挑題練習。"
                : "Manage every question: edit content, change tags and note links, practice a selection."}
            </p>
            {data && (
              <p className="text-[11px] font-mono text-zinc-400 mt-2">
                {zh
                  ? `共 ${data.total} 題 · 未連結 ${data.facets.unlinked_count} 題`
                  : `${data.total} questions · ${data.facets.unlinked_count} unlinked`}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu lang={lang} />
            <button
              type="button"
              onClick={() => setComposer({ editing: null })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors"
            >
              <Plus size={14} />
              <span>{zh ? "新增題目" : "New Question"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-zinc-200 p-4 sm:p-5 space-y-3">
        <div className="relative">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={zh ? "搜尋題目、選項或解析..." : "Search prompts, options, explanations..."}
            aria-label={zh ? "搜尋題目" : "Search questions"}
            className="w-full h-[38px] pl-9 pr-4 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {filterControls.map(([label, control]) => (
            <div key={label} className="grow basis-[8rem] min-w-0">
              {control}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleSelectVisible}
              disabled={visibleIds.length === 0}
              className="w-4 h-4 accent-zinc-950 cursor-pointer"
            />
            <span>
              {zh ? `全選目前結果（${data?.count ?? 0} 題）` : `Select all results (${data?.count ?? 0})`}
            </span>
          </label>
          <div className="flex items-center gap-2">
            {loading && data !== null && <Loader2 size={13} className="animate-spin text-zinc-400" />}
            {filtersActive && (
              <button
                type="button"
                onClick={() => {
                  setFilters((prev) => ({ ...DEFAULT_FILTERS, sort: prev.sort }));
                  setSearchInput("");
                  setSearch("");
                }}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
              >
                {zh ? "清除篩選" : "Clear filters"}
              </button>
            )}
          </div>
        </div>
      </div>
        </>
      )}

      {error && (
        <div className="px-4 py-3 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-700">{error}</div>
      )}

      {/* List */}
      {data === null ? (
        showSpinner ? (
          <div className="bg-white rounded-2xl border border-zinc-200 p-10 flex items-center justify-center gap-2 text-xs text-zinc-500">
            <Loader2 size={15} className="animate-spin" />
            <span>{zh ? "載入題庫中..." : "Loading question bank..."}</span>
          </div>
        ) : null
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-zinc-200 p-10 text-center space-y-3">
          <ListChecks size={26} className="mx-auto text-zinc-400" />
          <p className="text-xs text-zinc-500">
            {data.total === 0
              ? zh
                ? "題庫還沒有題目，先新增一題吧。"
                : "The bank is empty. Add your first question."
              : zh
                ? "沒有符合篩選條件的題目。"
                : "No questions match these filters."}
          </p>
        </div>
      ) : (
        <>
          <ul className="space-y-2.5 max-md:space-y-0 max-md:divide-y max-md:divide-zinc-200 max-md:border-t max-md:border-zinc-200">
            {renderedItems.map((entry) => (
              <QuestionRow
                key={entry.question.id}
                entry={entry}
                lang={lang}
                phone={phone}
                selecting={!phone || selecting}
                selected={selected.has(entry.question.id || "")}
                expanded={expanded.has(entry.question.id || "")}
                onToggleSelected={toggleSelected}
                onToggleExpanded={toggleExpanded}
                onEdit={editQuestion}
                onLinks={editLinks}
                onDelete={deleteQuestion}
                onToggleArchive={toggleArchive}
                onFilterNote={filterByNote}
              />
            ))}
          </ul>
          {hasMore && (
            <div ref={sentinelRef} className="flex justify-center py-3">
              <button
                type="button"
                onClick={() => setRenderWindow({ key: loadedKey ?? "", count: renderCount + PAGE_SIZE })}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer max-md:min-h-11"
              >
                {zh
                  ? `顯示更多（${renderCount} / ${items.length}）`
                  : `Show more (${renderCount} / ${items.length})`}
              </button>
            </div>
          )}
        </>
      )}

      {/* Batch bar */}
      {selected.size > 0 && (
        // Below md the window scrolls (fixed); from md up the workspace pane scrolls (sticky keeps it clear of the sidebar).
        <div className="fixed inset-x-3 bottom-[calc(var(--mobile-nav-h)+0.75rem)] z-40 md:sticky md:inset-x-auto md:bottom-5 md:z-30">
          <div className="max-w-3xl mx-auto rounded-2xl bg-zinc-950 text-white shadow-2xl px-3 py-2.5 flex md:flex-wrap items-center gap-1.5 max-md:overflow-x-auto max-md:whitespace-nowrap max-md:*:shrink-0">
            <span className="px-2 text-xs font-mono">
              {zh ? `已選 ${selected.size} 題` : `${selected.size} selected`}
            </span>
            <BatchButton
              icon={<Play size={13} />}
              label={zh ? "練習" : "Practice"}
              busy={practiceLoading}
              onClick={() => void startPractice(selectedIds)}
            />
            <BatchButton
              icon={<Tag size={13} />}
              label={zh ? "改標籤" : "Tags"}
              onClick={() => {
                setBatchTags([]);
                setPending({ kind: "tags", ids: selectedIds });
              }}
            />
            <BatchButton
              icon={<Link2 size={13} />}
              label={zh ? "筆記連結" : "Links"}
              onClick={() => setPending({ kind: "links", ids: selectedIds, initial: [], batch: true })}
            />
            <BatchButton
              icon={<Archive size={13} />}
              label={zh ? "封存" : "Archive"}
              onClick={() => void submitStatus(selectedIds, "archived")}
            />
            <BatchButton
              icon={<ArchiveRestore size={13} />}
              label={zh ? "取消封存" : "Unarchive"}
              onClick={() => void submitStatus(selectedIds, "active")}
            />
            <BatchButton
              icon={<Trash2 size={13} />}
              label={zh ? "刪除" : "Delete"}
              onClick={() => setPending({ kind: "delete", ids: selectedIds })}
            />
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="ml-auto p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label={zh ? "取消選取" : "Clear selection"}
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {composer && (
        <ManualQuestionComposer
          key={composer.editing?.id ?? "new"}
          note={null}
          lang={lang}
          defaultTags={filters.tags?.length === 1 && filters.tags[0] !== UNTAGGED_KEY ? filters.tags : undefined}
          editingQuestion={composer.editing}
          onCreated={() => void afterMutation()}
          onSaved={() => {
            if (composer.editing) setComposer(null);
          }}
          onClose={() => setComposer(null)}
        />
      )}

      {pending?.kind === "links" && (
        <QuestionLinkPickerModal
          open
          notes={notes}
          lang={lang}
          questionCount={pending.ids.length}
          initialNoteIds={pending.initial}
          allowModes={pending.batch}
          saving={saving}
          onSubmit={(noteIds, mode) => void submitLinks(pending.ids, noteIds, mode)}
          onClose={() => setPending(null)}
        />
      )}

      {pending?.kind === "tags" && (
        <ModalShell open onClose={() => setPending(null)} tier="nested" dismissDisabled={saving}>
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-4">
            <div>
              <h3 className="text-base font-bold font-display text-zinc-950">{zh ? "改標籤" : "Change Tags"}</h3>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                {zh
                  ? `套用到 ${pending.ids.length} 題中沒有連結筆記的題目；有連結的跟著筆記`
                  : `Applies to ${pending.ids.length} question(s); linked ones follow their note`}
              </p>
            </div>
            <TagPicker value={batchTags} onChange={setBatchTags} lang={lang} />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPending(null)}
                disabled={saving}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 text-xs font-medium text-zinc-600 hover:bg-zinc-100 cursor-pointer"
              >
                {zh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={saving || batchTags.length === 0}
                onClick={() => void submitTags(pending.ids, batchTags)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
              >
                {saving && <Loader2 size={13} className="animate-spin" />}
                <span>{zh ? "套用" : "Apply"}</span>
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {pending?.kind === "delete" && (
        <ModalShell open onClose={() => setPending(null)} tier="confirm" dismissDisabled={saving}>
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold font-display text-zinc-950">
              {zh ? `永久刪除 ${pending.ids.length} 題？` : `Delete ${pending.ids.length} question(s)?`}
            </h3>
            <p className="text-xs text-zinc-600 leading-relaxed">
              {zh
                ? "題目與它的熟練度紀錄會一起刪除，無法復原。若只是想從筆記拿掉，請改用「筆記連結」。"
                : "The question and its mastery record are removed permanently. To only detach it from notes, use Links instead."}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPending(null)}
                disabled={saving}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 text-xs font-medium text-zinc-600 hover:bg-zinc-100 cursor-pointer"
              >
                {zh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitDelete(pending.ids)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
              >
                {saving && <Loader2 size={13} className="animate-spin" />}
                <span>{zh ? "永久刪除" : "Delete"}</span>
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}

function BatchButton({
  icon,
  label,
  onClick,
  busy = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-50 cursor-pointer"
    >
      {busy ? <Loader2 size={13} className="animate-spin" /> : icon}
      <span>{label}</span>
    </button>
  );
}

function ExportMenu({ lang }: { lang: MentorionLang }) {
  const zh = lang === "zh-Hant";
  const [open, setOpen] = useState(false);
  const formats = [
    { fmt: "json", label: zh ? "JSON（Vault 備份）" : "JSON (Vault backup)" },
    { fmt: "csv", label: zh ? "CSV（試算表／Anki）" : "CSV (spreadsheet / Anki)" },
    { fmt: "md", label: zh ? "Markdown 考卷" : "Markdown exam" },
  ];
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-800 cursor-pointer transition-colors"
      >
        <Download size={13} />
        <span>{zh ? "匯出" : "Export"}</span>
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="absolute right-0 mt-1.5 z-30 w-52 rounded-xl border border-zinc-200 bg-white shadow-lg p-1">
          {formats.map((f) => (
            <a
              key={f.fmt}
              href={`/api/questions/export?format=${f.fmt}`}
              onClick={() => setOpen(false)}
              className="block px-3 py-2 rounded-lg text-xs text-zinc-700 hover:bg-zinc-100"
            >
              {f.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

const QuestionRow = memo(function QuestionRow({
  entry,
  lang,
  phone,
  selecting,
  selected,
  expanded,
  onToggleSelected,
  onToggleExpanded,
  onEdit,
  onLinks,
  onDelete,
  onToggleArchive,
  onFilterNote,
}: {
  entry: QuestionBankEntry;
  lang: MentorionLang;
  phone: boolean;
  /** Checkboxes; on a phone only after "Select" */
  selecting: boolean;
  selected: boolean;
  expanded: boolean;
  onToggleSelected: (id: string) => void;
  onToggleExpanded: (id: string) => void;
  onEdit: (entry: QuestionBankEntry) => void;
  onLinks: (entry: QuestionBankEntry) => void;
  onDelete: (entry: QuestionBankEntry) => void;
  onToggleArchive: (entry: QuestionBankEntry) => void;
  onFilterNote: (noteId: number) => void;
}) {
  const zh = lang === "zh-Hant";
  const q = entry.question;
  const id = q.id || "";
  const mastery = getMasteryDotMeta(entry.mastery_score ?? undefined, lang);
  const difficulty = typeof q.difficulty === "number" && q.difficulty >= 1 ? q.difficulty : null;
  const archived = q.status === "archived";
  const actions = (
    <>
      <IconButton label={zh ? "編輯" : "Edit"} onClick={() => onEdit(entry)} icon={<Pencil size={14} />} />
      <IconButton label={zh ? "筆記連結" : "Links"} onClick={() => onLinks(entry)} icon={<Link2 size={14} />} />
      <IconButton
        label={archived ? (zh ? "取消封存" : "Unarchive") : zh ? "封存" : "Archive"}
        onClick={() => onToggleArchive(entry)}
        icon={archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
      />
      <IconButton label={zh ? "刪除" : "Delete"} onClick={() => onDelete(entry)} icon={<Trash2 size={14} />} danger />
    </>
  );

  return (
    <li
      className={`${phone ? "phone-plain" : ""} rounded-2xl border bg-white transition-colors ${
        selected ? "border-zinc-950 ring-1 ring-zinc-950" : "border-zinc-200"
      }`}
    >
      <div className="flex items-start gap-3 max-md:py-3.5 md:p-4">
        {selecting && (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => id && onToggleSelected(id)}
            aria-label={zh ? "選取題目" : "Select question"}
            className="mt-1 w-4 h-4 max-md:size-5 shrink-0 accent-zinc-950 cursor-pointer"
          />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <button
            type="button"
            onClick={() => id && (phone && selecting ? onToggleSelected(id) : onToggleExpanded(id))}
            aria-expanded={expanded}
            className="w-full text-left cursor-pointer"
          >
            <MathText
              text={q.prompt}
              className={`text-sm text-zinc-900 leading-relaxed ${expanded && !phone ? "" : "line-clamp-2"}`}
            />
          </button>
          {phone && !expanded ? (
            <p className="flex items-center gap-2 overflow-hidden whitespace-nowrap text-xs text-zinc-500">
              <span>{getQuestionTypeLabel(q.type, lang)}</span>
              <span className={mastery.textClass}>{mastery.label}</span>
              {archived && <span>{zh ? "封存" : "Archived"}</span>}
              <span className="truncate">{entry.linked_notes[0]?.title ?? (zh ? "未連結" : "Unlinked")}</span>
            </p>
          ) : (
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-medium">
              {getQuestionTypeLabel(q.type, lang)}
            </span>
            <span className="px-1.5 py-0.5 rounded border border-zinc-200 text-zinc-600 font-mono">
              {tagText(q.tags, lang, tagLabel(UNTAGGED_KEY, lang))}
            </span>
            {q.variables && Object.keys(q.variables).length > 0 && (
              <span
                className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 font-mono"
                title={zh ? "每次練習隨機帶入數字" : "Numbers change every practice"}
              >
                {zh ? "變數" : "vars"} · {Object.keys(q.variables).join(", ")}
              </span>
            )}
            {difficulty && (
              <span className="px-1.5 py-0.5 rounded bg-zinc-50 text-zinc-500 font-mono">{"★".repeat(difficulty)}</span>
            )}
            <span className={`inline-flex items-center gap-1 ${mastery.textClass}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${mastery.dotClass}`} />
              {mastery.label}
            </span>
            {archived && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700 font-medium">
                <Archive size={10} />
                {zh ? "封存" : "Archived"}
              </span>
            )}
            {entry.linked_notes.length > 0 ? (
              entry.linked_notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onFilterNote(n.id)}
                  title={zh ? "只看這篇筆記的題目" : "Filter by this note"}
                  className="inline-flex items-center gap-1 max-w-[14rem] px-1.5 py-0.5 rounded bg-zinc-950/5 text-zinc-700 hover:bg-zinc-950/10 cursor-pointer"
                >
                  <Link2 size={10} className="shrink-0" />
                  <span className="truncate">{n.title}</span>
                </button>
              ))
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800">
                <Unlink size={10} />
                <span className="truncate max-w-[14rem]">
                  {q.former_note_title
                    ? zh
                      ? `未連結 · 原屬「${q.former_note_title}」`
                      : `Unlinked · was "${q.former_note_title}"`
                    : zh
                      ? "未連結"
                      : "Unlinked"}
                </span>
              </span>
            )}
            <CopyIdButton id={q.id} lang={lang} />
          </div>
          )}
          {phone && expanded && <div className="-ml-2 flex items-center gap-1">{actions}</div>}
        </div>
        {/* Phones show the actions only once the question is open. */}
        <div className="hidden md:flex shrink-0 items-center gap-0.5">{actions}</div>
      </div>
      {expanded && (
        <div className="border-t border-zinc-100 px-4 sm:px-5 py-4 bg-zinc-50/60 rounded-b-2xl max-md:mb-3 max-md:rounded-xl max-md:border-0">
          <QuestionContentViewer question={q} lang={lang} compact />
          {entry.attempts > 0 && (
            <p className="mt-3 text-[11px] font-mono text-zinc-400">
              {zh
                ? `作答 ${entry.attempts} 次 · 答對 ${entry.correct_count} 次`
                : `${entry.attempts} attempts · ${entry.correct_count} correct`}
              {entry.next_review_date
                ? zh
                  ? ` · 下次複習 ${entry.next_review_date}`
                  : ` · next review ${entry.next_review_date}`
                : ""}
            </p>
          )}
        </div>
      )}
    </li>
  );
});

function IconButton({
  label,
  icon,
  onClick,
  danger = false,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`p-2 rounded-lg cursor-pointer transition-colors ${
        danger ? "text-zinc-400 hover:text-rose-600 hover:bg-rose-50" : "text-zinc-400 hover:text-zinc-950 hover:bg-zinc-100"
      }`}
    >
      {icon}
    </button>
  );
}

