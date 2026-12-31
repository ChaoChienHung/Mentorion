import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Copy,
  Loader2,
  Lock,
  Menu,
  Pencil,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlink,
} from "lucide-react";
import type { Note, QuestionBankInitialFilter, QuizQuestion, Task } from "../types";
import { useBackLayer } from "../hooks/useBackLayer";
import { usePhone } from "../hooks/usePhone";
import { FilterRow, FilterSheetFooter, PhoneListHeader } from "./PhoneListHeader";
import { PhoneOutline } from "./PhoneOutline";
import { PhoneSheet, SheetAction } from "./PhoneSheet";
import { PhoneTopBar } from "./PhoneTopBar";
import { NoteQuizModal } from "./NoteQuizModal";
import { QuestionBankManagerModal } from "./QuestionBankManagerModal";
import { AiNoteComposerPanel, type StructuredNoteDraft } from "./AiNoteComposerPanel";
import { NoteKindLabel } from "./NoteKindLabel";
import { NoteProse } from "./NoteProse";
import { NoteTextarea } from "./NoteTextarea";
import { TagPicker } from "./TagPicker";
import { usePendingImages } from "../hooks/usePendingImages";
import { TagFilterDropdown } from "./TagFilterDropdown";
import { ConfirmDialog } from "./FeedbackOverlay";
import { ScheduleNoteModal } from "./ScheduleNoteModal";
import { useActionNotify } from "../hooks/useActionNotify";
import { MENTORION_COPY, type MentorionLang } from "../i18n";
import { opensWithTitle } from "../utils/noteTitle";
import { getMasteryDotMeta } from "../utils/questionMeta";
import {
  buildTagFilterOptions,
  matchesSelectedTags,
  resolveSelectedTags,
  tagLabel,
  tagSearchText,
  tagText,
  UNTAGGED_KEY,
} from "../utils/tags";
import { toLocalDateStr } from "../utils/date";
import { readApiError } from "../utils/apiError";
import { attachOutline, jumpTo } from "../markdown-viewer/outline.ts";
import { renderMentorionMarkdown } from "../utils/markdown";
import { buildNoteIndex, notesLinkingTo } from "../utils/noteLinks";
import { resetWorkspaceScroll } from "../utils/scroll";

interface EditorialReaderViewProps {
  notes: Note[];
  tasks: Task[];
  lang: MentorionLang;
  llmAvailable?: boolean;
  onCopyQuizPrompt: (note: Note) => void;
  onNoteCreated: () => Promise<void> | void;
  onPracticeLogged?: () => Promise<void> | void;
  onOpenRevisionTask?: (task: Task) => void;
  /** Jump to the Question Bank tab (e.g. pre-filtered to unlinked questions). */
  onOpenQuestionBank?: (filter: QuestionBankInitialFilter) => void;
}

export function EditorialReaderView({
  notes,
  tasks,
  lang,
  llmAvailable = false,
  onCopyQuizPrompt,
  onNoteCreated,
  onPracticeLogged,
  onOpenRevisionTask,
  onOpenQuestionBank,
}: EditorialReaderViewProps) {
  const t = MENTORION_COPY[lang];
  const phone = usePhone();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const listScroll = useRef(0);
  const { notifySuccess, notifyError } = useActionNotify();
  // Default to null -> Library Index view (never auto-jumps into the first article)
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [sortBy, setSortBy] = useState<"review_date" | "alphabetical">("review_date");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [rawSelectedTags, setRawSelectedTags] = useState<string[] | null>(null);
  const [quizOpen, setQuizOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [questionManagerOpen, setQuestionManagerOpen] = useState(false);
  const [unlinkedCount, setUnlinkedCount] = useState(0);

  const refreshUnlinkedCount = useCallback(async () => {
    try {
      const res = await fetch("/api/questions/unlinked");
      if (!res.ok) return;
      const data = await res.json();
      setUnlinkedCount(Number(data.count ?? (data.questions || []).length) || 0);
    } catch {
      // Ignore network hiccup on badge refresh
    }
  }, []);

  useEffect(() => {
    void refreshUnlinkedCount();
  }, [refreshUnlinkedCount, notes.length]);
  const [creatingNote, setCreatingNote] = useState(false);
  const [composerMode, setComposerMode] = useState<"manual" | "ai">("manual");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [draftContent, setDraftContent] = useState("");
  const [draftQuestions, setDraftQuestions] = useState<QuizQuestion[]>([]);
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaveError, setNoteSaveError] = useState<string | null>(null);
  const [pendingDeleteNote, setPendingDeleteNote] = useState<Note | null>(null);
  const [deletingNote, setDeletingNote] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editContent, setEditContent] = useState("");
  const [editPreview, setEditPreview] = useState(false);
  const draftImages = usePendingImages();
  const editImages = usePendingImages();
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useLayoutEffect(() => {
    resetWorkspaceScroll();
    // Back in the list: where the reader left it.
    if (phone && selectedId === null && !creatingNote) window.scrollTo({ top: listScroll.current, behavior: "instant" });
  }, [creatingNote, composerMode, selectedId, editingNote, phone]);

  // Map each note_id to its earliest pending review task date (fallback to note.next_review_date)
  const nextReviewDateByNote = useMemo(() => {
    const map = new Map<number, string>();
    for (const tk of tasks) {
      if (tk.is_completed) continue;
      const existing = map.get(tk.note_id);
      if (!existing || tk.scheduled_date < existing) {
        map.set(tk.note_id, tk.scheduled_date);
      }
    }
    for (const n of notes) {
      if (!map.has(n.id) && n.next_review_date) {
        map.set(n.id, n.next_review_date);
      }
    }
    return map;
  }, [tasks, notes]);

  const noteTagOptions = useMemo(
    () => buildTagFilterOptions(notes),
    [notes],
  );
  const activeTags = useMemo(
    () => resolveSelectedTags(rawSelectedTags, noteTagOptions),
    [rawSelectedTags, noteTagOptions],
  );

  const sortedNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = notes.filter((n) => {
      if (!matchesSelectedTags(n.tags, activeTags)) {
        return false;
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        tagSearchText(n.tags, lang).includes(q) ||
        (n.content || "").toLowerCase().includes(q)
      );
    });

    if (sortBy === "alphabetical") {
      return filtered.sort((a, b) => a.title.localeCompare(b.title));
    }

    // Default: review_date (earliest scheduled review first; unscheduled last, then alphabetical)
    return filtered.sort((a, b) => {
      const da = nextReviewDateByNote.get(a.id);
      const db = nextReviewDateByNote.get(b.id);
      if (da && db) {
        const cmp = da.localeCompare(db);
        return cmp !== 0 ? cmp : a.title.localeCompare(b.title);
      }
      if (da) return -1;
      if (db) return 1;
      return a.title.localeCompare(b.title);
    });
  }, [notes, searchQuery, activeTags, sortBy, nextReviewDateByNote, lang]);

  // Priority pending review tasks due today or earlier (Revision/New only, sorted earliest first)
  const todayStr = toLocalDateStr();
  const priorityTasks = useMemo(() => {
    const noteIds = new Set(notes.map((n) => n.id));
    const sorted = tasks
      .filter(
        (tk) =>
          !tk.is_completed &&
          !tk.is_archived &&
          tk.type !== "practice" &&
          tk.scheduled_date <= todayStr &&
          noteIds.has(tk.note_id),
      )
      .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
    const seen = new Set<number>();
    const deduped: Task[] = [];
    for (const tk of sorted) {
      if (seen.has(tk.note_id)) continue;
      seen.add(tk.note_id);
      deduped.push(tk);
    }
    return deduped;
  }, [tasks, notes, todayStr]);

  const noteIndex = useMemo(() => buildNoteIndex(notes), [notes]);
  const activeIndex = sortedNotes.findIndex((n) => n.id === selectedId);
  const activeNote =
    activeIndex >= 0
      ? sortedNotes[activeIndex]
      : notes.find((n) => n.id === selectedId) ?? null;

  const activeNoteTasks = useMemo(() => {
    if (!activeNote) return [];
    return tasks
      .filter((tk) => tk.note_id === activeNote.id && !tk.is_archived)
      .sort(
        (a, b) =>
          Number(a.is_completed) - Number(b.is_completed) ||
          b.scheduled_date.localeCompare(a.scheduled_date) ||
          b.id - a.id,
      );
  }, [tasks, activeNote]);

  const activeRevisionForNote = useMemo(
    () =>
      activeNoteTasks.find((tk) => !tk.is_completed && tk.type !== "practice") ?? null,
    [activeNoteTasks],
  );
  const prevNote = activeIndex > 0 ? sortedNotes[activeIndex - 1] : null;
  const nextNote =
    activeIndex >= 0 && activeIndex < sortedNotes.length - 1
      ? sortedNotes[activeIndex + 1]
      : null;

  const renderedHtml = useMemo(
    () => (activeNote ? renderMentorionMarkdown(activeNote.content || "", activeNote.id, noteIndex) : ""),
    [activeNote, noteIndex],
  );
  const backlinks = useMemo(
    () => (activeNote ? notesLinkingTo(activeNote, notes, noteIndex) : []),
    [activeNote, notes, noteIndex],
  );

  // --- Links between notes ---
  const proseRef = useRef<HTMLDivElement>(null);
  const pendingSectionRef = useRef("");
  const [followed, setFollowed] = useState<{ from: number; to: number }[]>([]);
  const cameFrom = followed[followed.length - 1];
  const previousNote =
    cameFrom && cameFrom.to === selectedId ? notes.find((n) => n.id === cameFrom.from) : undefined;

  const scrollToSection = (section: string) => {
    const wanted = section.trim().toLowerCase();
    const heading = [...(proseRef.current?.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? [])].find(
      (h) => h.textContent?.trim().toLowerCase() === wanted,
    );
    if (heading) jumpTo(heading);
  };

  const openNote = (noteId: number) => {
    setSelectedId(noteId);
    setQuizOpen(false);
    setEditingNote(false);
    setEditError(null);
  };

  const goBack = () => {
    if (creatingNote) {
      closeComposer();
    } else if (editingNote) {
      const changed =
        editTitle !== activeNote?.title ||
        editContent !== (activeNote?.content || "") ||
        editTags.join() !== (activeNote?.tags ?? []).join();
      if (changed) notifyError(lang === "zh-Hant" ? "還有未儲存的修改，請先儲存或取消" : "Save or cancel your changes first");
      else setEditingNote(false);
    } else if (previousNote) {
      setFollowed((prev) => prev.slice(0, -1));
      setSelectedId(previousNote.id);
    } else {
      setSelectedId(null);
    }
  };
  useBackLayer(activeNote !== null || creatingNote, goBack);

  // The top bar shows the title once the big one has scrolled away.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [titleGone, setTitleGone] = useState(false);
  useEffect(() => {
    const title = titleRef.current;
    if (!phone || !title) return;
    const observer = new IntersectionObserver(([e]) => setTitleGone(!e.isIntersecting), { rootMargin: "-56px 0px 0px" });
    observer.observe(title);
    return () => observer.disconnect();
  }, [phone, selectedId, editingNote, creatingNote]);

  const openLinkedNote = (noteId: number, section = "") => {
    if (noteId === selectedId) {
      scrollToSection(section);
      return;
    }
    if (selectedId !== null) setFollowed((prev) => [...prev, { from: selectedId, to: noteId }]);
    pendingSectionRef.current = section;
    setSelectedId(noteId);
  };

  const handleProseClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const link = (e.target as Element).closest<HTMLElement>("[data-note-id]");
    if (!link) return;
    e.preventDefault();
    openLinkedNote(Number(link.dataset.noteId), link.dataset.section);
  };

  useEffect(() => {
    if (!pendingSectionRef.current) return;
    scrollToSection(pendingSectionRef.current);
    pendingSectionRef.current = "";
  }, [selectedId]);

  useEffect(() => {
    // Phones have a button for it in the top bar.
    if (!proseRef.current || phone) return;
    return attachOutline(proseRef.current, { label: lang === "zh-Hant" ? "目錄" : "Contents" });
  }, [renderedHtml, editingNote, creatingNote, lang, phone]);

  const editPreviewHtml = useMemo(
    () => (editingNote && editPreview ? renderMentorionMarkdown(editContent || "", activeNote?.id, undefined, editImages.previews) : ""),
    [editingNote, editPreview, editContent, activeNote?.id, editImages.previews],
  );

  const startEditingNote = (note: Note) => {
    if (!note.is_editable) return;
    setEditTitle(note.title);
    setEditTags(note.tags);
    setEditContent(note.content || "");
    editImages.clear();
    setEditPreview(false);
    setEditError(null);
    setEditingNote(true);
  };

  const cancelEditingNote = () => {
    setEditingNote(false);
    setEditError(null);
  };

  const handleSaveNoteEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote || !activeNote.is_editable || savingEdit) return;
    const cleanTitle = editTitle.trim();
    if (!cleanTitle) {
      setEditError(lang === "zh-Hant" ? "標題不可為空。" : "Title cannot be empty.");
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const content = await editImages.upload(activeNote.id, editContent);
      const res = await fetch(`/api/library/notes/${activeNote.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanTitle,
          tags: editTags,
          content,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const parsed = readApiError(errData, `Failed (${res.status})`);
        setEditError(parsed.message);
        notifyError(parsed.message);
        return;
      }
      await onNoteCreated();
      editImages.clear();
      setEditingNote(false);
      notifySuccess(lang === "zh-Hant" ? "已儲存筆記變更" : "Note changes saved");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEditError(msg);
      notifyError(msg);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCopyPrompt = (note: Note) => {
    onCopyQuizPrompt(note);
    setCopiedId(note.id);
    window.setTimeout(() => setCopiedId((curr) => (curr === note.id ? null : curr)), 2000);
  };

  const handleDeleteNoteFromLibrary = (note: Note) => {
    setPendingDeleteNote(note);
  };

  const [togglingArchive, setTogglingArchive] = useState(false);
  const handleToggleArchive = async (note: Note) => {
    if (togglingArchive) return;
    const archive = (note.status ?? "active") !== "archived";
    setTogglingArchive(true);
    try {
      const res = await fetch(`/api/notes/${note.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: archive ? "archived" : "active" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `Failed (${res.status})`);
      await onNoteCreated();
      notifySuccess(
        lang === "zh-Hant"
          ? archive
            ? `已封存「${note.title}」：不排任務、不進題目池，排程保留`
            : `已取消封存「${note.title}」：接著原本的進度`
          : archive
            ? `Archived "${note.title}": no tasks or quiz pool; schedule kept`
            : `Unarchived "${note.title}": schedule resumes`,
      );
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingArchive(false);
    }
  };

  const confirmDeleteNoteFromLibrary = async () => {
    if (!pendingDeleteNote || deletingNote) return;
    setDeletingNote(true);
    const removedTitle = pendingDeleteNote.title;
    try {
      const res = await fetch(`/api/library/notes/${pendingDeleteNote.id}`, { method: "DELETE" });
      if (res.ok) {
        void refreshUnlinkedCount();
        await onNoteCreated();
        setPendingDeleteNote(null);
        setSelectedId(null);
        setDrawerOpen(false);
        notifySuccess(
          lang === "zh-Hant"
            ? `已移除「${removedTitle}」`
            : `Removed "${removedTitle}"`,
        );
      } else {
        const errData = await res.json().catch(() => ({}));
        notifyError(
          typeof errData.detail === "string"
            ? errData.detail
            : lang === "zh-Hant"
              ? "移除筆記失敗"
              : "Failed to remove note",
        );
      }
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingNote(false);
    }
  };

  const closeComposer = () => {
    setCreatingNote(false);
    setComposerMode("manual");
    setDraftQuestions([]);
    setNoteSaveError(null);
  };

  const saveLibraryNote = async (draft: {
    title: string;
    tags: string[];
    content: string;
    questions: QuizQuestion[];
  }) => {
    if (!draft.title.trim()) return;
    setSavingNote(true);
    setNoteSaveError(null);
    try {
      const res = await fetch("/api/library/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title.trim(),
          tags: draft.tags,
          content: draft.content,
          questions: draft.questions,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(
          typeof errData.detail === "string"
            ? errData.detail
            : lang === "zh-Hant"
              ? "儲存筆記失敗"
              : "Failed to save note",
        );
      }
      const created = (await res.json()) as { id: number };
      const createdTitle = draft.title.trim();
      // The note exists from here on, so a failed picture is reported instead of offering to save the note again.
      let imageError = "";
      try {
        const content = await draftImages.upload(created.id, draft.content);
        if (content !== draft.content) {
          const patched = await fetch(`/api/library/notes/${created.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content }),
          });
          if (!patched.ok) throw new Error(`Failed (${patched.status})`);
        }
      } catch (err) {
        imageError = err instanceof Error ? err.message : String(err);
      }
      await onNoteCreated();
      draftImages.clear();
      setDraftTitle("");
      setDraftTags([]);
      setDraftContent("");
      setDraftQuestions([]);
      setComposerMode("manual");
      setCreatingNote(false);
      setSelectedId(created.id);
      if (imageError) {
        notifyError(
          lang === "zh-Hant"
            ? `筆記已建立，但有圖片沒存成功，請在編輯時重新加入（${imageError}）`
            : `Note created, but a picture was not saved; add it again while editing (${imageError})`,
        );
      } else {
        notifySuccess(
          lang === "zh-Hant" ? `已建立筆記「${createdTitle}」` : `Created note "${createdTitle}"`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setNoteSaveError(msg);
      notifyError(msg);
    } finally {
      setSavingNote(false);
    }
  };

  const handleCreateLibraryNote = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveLibraryNote({
      title: draftTitle,
      tags: draftTags,
      content: draftContent,
      questions: draftQuestions,
    });
  };

  const handleLoadAiDraftIntoEditor = (draft: StructuredNoteDraft) => {
    setDraftTitle(draft.title);
    setDraftTags(draft.tags);
    setDraftContent(draft.content);
    setDraftQuestions(draft.questions || []);
    setNoteSaveError(null);
    setComposerMode("manual");
  };

  // --- NEW NOTE COMPOSER ---
  if (creatingNote) {
    return (
      <div className="max-w-4xl mx-auto rounded-3xl px-6 py-8 md:px-12 md:py-11 space-y-6 bg-white border border-zinc-200/75 shadow-[0_4px_24px_-8px_rgba(15,23,42,0.07)] mentorion-view-enter">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-100 pb-4">
          <h2 className="text-2xl font-bold font-display text-zinc-950">
            {lang === "zh-Hant" ? "新增筆記至筆記庫" : "Create Library Note"}
          </h2>

          <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100/90 border border-zinc-200/60">
            <button
              type="button"
              onClick={() => setComposerMode("manual")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                composerMode === "manual"
                  ? "bg-white text-zinc-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              {lang === "zh-Hant" ? "手動撰寫" : "Manual"}
            </button>
            <button
              type="button"
              onClick={() => setComposerMode("ai")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                composerMode === "ai"
                  ? "bg-white text-zinc-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Sparkles size={13} />
              <span>{lang === "zh-Hant" ? "AI 結構化整理" : "AI Structuring"}</span>
            </button>
          </div>
        </div>

        {noteSaveError && <p className="text-xs text-rose-600">{noteSaveError}</p>}

        {composerMode === "ai" ? (
          <AiNoteComposerPanel
            lang={lang}
            llmAvailable={llmAvailable}
            initialTitleHint={draftTitle}
            initialTagsHint={draftTags}
            savingNote={savingNote}
            onSaveDirect={(draft) => saveLibraryNote(draft)}
            onLoadIntoEditor={handleLoadAiDraftIntoEditor}
            onCancel={closeComposer}
          />
        ) : (
          <form onSubmit={handleCreateLibraryNote} className="space-y-5">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-1.5">
                  {lang === "zh-Hant" ? "標題" : "Title"}
                </label>
                <input
                  type="text"
                  required
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder={lang === "zh-Hant" ? "例如：Transformer Attention" : "e.g. Transformer Attention"}
                  className="w-full px-4 py-2.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 focus:bg-white focus:border-zinc-400 focus:outline-none text-sm"
                />
              </div>
              <div className="flex items-start gap-3">
                <span className="shrink-0 pt-3 text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  {lang === "zh-Hant" ? "標籤" : "Tags"}
                </span>
                <div className="min-w-0 flex-1">
                  <TagPicker value={draftTags} onChange={setDraftTags} lang={lang} />
                </div>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-1.5">
                Markdown (LaTeX $...$ / $$...$$ supported)
              </label>
              <NoteTextarea
                rows={10}
                value={draftContent}
                onChange={setDraftContent}
                onAddImages={draftImages.add}
                lang={lang}
                placeholder="# Heading..."
                ariaLabel={lang === "zh-Hant" ? "Markdown 內容" : "Markdown content"}
              />
            </div>

            {draftQuestions.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-4 py-3">
                <span className="text-xs font-medium text-zinc-800">
                  {lang === "zh-Hant"
                    ? `已附帶 ${draftQuestions.length} 題測驗題，儲存時將一併寫入題庫`
                    : `${draftQuestions.length} quiz question(s) staged — will be saved with this note`}
                </span>
                <button
                  type="button"
                  onClick={() => setDraftQuestions([])}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-950 underline cursor-pointer"
                >
                  {lang === "zh-Hant" ? "清除附帶題目" : "Clear staged questions"}
                </button>
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={closeComposer}
                className="px-5 py-2.5 rounded-xl border border-zinc-200/90 bg-white hover:bg-zinc-50 text-zinc-700 text-sm font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                {lang === "zh-Hant" ? "取消" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={savingNote}
                className="px-6 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-sm font-medium cursor-pointer shadow-xs"
              >
                {lang === "zh-Hant" ? "儲存至筆記庫" : "Save to Library"}
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  // --- LIBRARY INDEX PAGE (Default when no article is selected) ---
  if (!activeNote && phone) {
    const zh = lang === "zh-Hant";
    const filterCount = (activeTags === null ? 0 : 1) + (sortBy === "review_date" ? 0 : 1);
    return (
      <div className="text-left mentorion-view-enter">
        <PhoneListHeader
          lang={lang}
          title={t.navReading}
          actions={
            <button type="button" onClick={() => setCreatingNote(true)} aria-label={zh ? "新增筆記" : "New note"} className="-mr-2 p-3 text-zinc-900">
              <Plus size={22} />
            </button>
          }
          search={searchQuery}
          onSearch={setSearchQuery}
          placeholder={zh ? "搜尋筆記" : "Search notes"}
          filterCount={filterCount}
          onOpenFilters={() => setFiltersOpen(true)}
          count={zh ? `${sortedNotes.length} 篇` : `${sortedNotes.length} notes`}
        />
        {sortedNotes.length === 0 ? (
          <p className="py-16 text-center text-sm text-zinc-500">
            {notes.length === 0 ? t.readingEmptyDesc : zh ? "沒有符合條件的筆記" : "No notes match"}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-200 border-t border-zinc-200">
            {sortedNotes.map((note) => {
              const date = nextReviewDateByNote.get(note.id);
              const due = Boolean(date && date <= todayStr);
              const mastery = getMasteryDotMeta(note.mastery_level ?? 0, lang);
              return (
                <li key={note.id}>
                  <button
                    type="button"
                    onClick={() => {
                      listScroll.current = window.scrollY;
                      openNote(note.id);
                    }}
                    className="w-full py-3.5 text-left"
                  >
                    <span className="line-clamp-2 text-base font-semibold leading-snug text-zinc-950">{note.title}</span>
                    <span className="mt-1.5 flex items-center gap-2 overflow-hidden whitespace-nowrap text-xs text-zinc-500">
                      <NoteKindLabel kind={note.kind} />
                      <span className={due ? "font-semibold text-zinc-950" : ""}>
                        {note.status === "archived"
                          ? zh
                            ? "封存"
                            : "Archived"
                          : due
                            ? zh
                              ? "該複習了"
                              : "Due"
                            : date
                              ? date.slice(5).replace("-", "/")
                              : zh
                                ? "未排程"
                                : "Unscheduled"}
                      </span>
                      <span className={mastery.textClass}>{mastery.label}</span>
                      <span className="truncate">{tagText(note.tags, lang, tagLabel(UNTAGGED_KEY, lang))}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <PhoneSheet
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          title={zh ? "篩選與排序" : "Filter and sort"}
          lang={lang}
          footer={
            <FilterSheetFooter
              lang={lang}
              onClear={() => {
                setRawSelectedTags(null);
                setSortBy("review_date");
              }}
              onDone={() => setFiltersOpen(false)}
              resultLabel={zh ? `看 ${sortedNotes.length} 篇` : `Show ${sortedNotes.length}`}
            />
          }
        >
          <FilterRow label={zh ? "標籤" : "Tags"}>
            <TagFilterDropdown
              options={noteTagOptions}
              selectedKeys={activeTags}
              onChange={setRawSelectedTags}
              allLabel={zh ? "全部標籤" : "All Tags"}
              lang={lang}
              className="w-full"
            />
          </FilterRow>
          <FilterRow label={zh ? "排序" : "Sort"}>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1">
              {(
                [
                  ["review_date", zh ? "複習日期" : "Review date"],
                  ["alphabetical", zh ? "標題" : "Title"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={sortBy === value}
                  onClick={() => setSortBy(value)}
                  className={`min-h-10 rounded-lg text-sm font-medium ${sortBy === value ? "bg-white text-zinc-950 shadow-xs" : "text-zinc-600"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </FilterRow>
          <div className="mt-2 border-t border-zinc-200 pt-1">
            <SheetAction
              icon={<Unlink size={17} />}
              label={zh ? "看未連結筆記的題目" : "Questions without a note"}
              detail={String(unlinkedCount)}
              onClick={() => onOpenQuestionBank?.({ link: "unlinked" })}
            />
          </div>
        </PhoneSheet>
      </div>
    );
  }

  if (!activeNote) {
    return (
      <div className="max-w-5xl mx-auto space-y-8 mentorion-view-enter">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-zinc-200/75 pb-6">
          <div>
            <div className="text-xs font-mono uppercase tracking-[0.2em] text-zinc-400">
              MENTORION · LIBRARY INDEX
            </div>
            <h1 className="text-3xl md:text-4xl font-bold font-display text-zinc-950 mt-2">
              {t.navReading}
            </h1>
            <p className="text-sm text-zinc-500 mt-1.5">
              {lang === "zh-Hant"
                ? `共收錄 ${notes.length} 篇筆記，點擊任一篇進入全寬無干擾閱讀模式。`
                : `${notes.length} notes indexed. Select any note for full-width distraction-free reading.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenQuestionBank?.({ link: "unlinked" })}
              title={lang === "zh-Hant" ? "到題庫查看未連結題目" : "Open unlinked questions in the Question Bank"}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all ${
                unlinkedCount > 0
                  ? "border-zinc-300 bg-white text-zinc-900 hover:border-zinc-400 hover:bg-zinc-50"
                  : "border-zinc-200/90 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900"
              }`}
            >
              <Unlink size={15} />
              <span>{lang === "zh-Hant" ? "未連結題目" : "Unlinked Qs"}</span>
              {unlinkedCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-zinc-900 text-white text-[11px] font-mono leading-none">
                  {unlinkedCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setCreatingNote(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium cursor-pointer shadow-xs"
            >
              <Plus size={16} />
              <span>{lang === "zh-Hant" ? "新增筆記" : "New Note"}</span>
            </button>
          </div>
        </div>

        {/* Tag Filter + Search filter + Simple Sort Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <TagFilterDropdown
              options={noteTagOptions}
              selectedKeys={activeTags}
              onChange={setRawSelectedTags}
              allLabel={lang === "zh-Hant" ? "全部標籤" : "All Tags"}
              lang={lang}
            />
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={lang === "zh-Hant" ? "篩選標題或標籤..." : "Filter by title or tag..."}
                className="w-full h-[38px] pl-9 pr-4 rounded-xl text-xs bg-white border border-zinc-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-zinc-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="inline-flex items-center h-[38px] p-1 rounded-xl bg-zinc-100/90 border border-zinc-200/60">
            <button
              type="button"
              onClick={() => setSortBy("review_date")}
              className={`h-full px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                sortBy === "review_date"
                  ? "bg-white text-zinc-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              {lang === "zh-Hant" ? "依複習日期" : "Review Date"}
            </button>
            <button
              type="button"
              onClick={() => setSortBy("alphabetical")}
              className={`h-full px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                sortBy === "alphabetical"
                  ? "bg-white text-zinc-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              {lang === "zh-Hant" ? "依字母順序" : "Alphabetical"}
            </button>
          </div>
        </div>

        {notes.length === 0 ? (
          <div className="rounded-2xl border border-zinc-200/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] px-10 py-16 text-center space-y-3">
            <BookOpen size={36} className="mx-auto text-zinc-400" />
            <p className="text-xl font-semibold text-zinc-950">{t.readingEmptyTitle}</p>
            <p className="text-sm text-zinc-500">{t.readingEmptyDesc}</p>
          </div>
        ) : sortedNotes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-200 bg-white px-8 py-14 text-center space-y-3">
            <p className="text-sm font-medium text-zinc-700">
              {lang === "zh-Hant"
                ? "沒有符合目前搜尋或標籤條件的筆記。"
                : "No notes match the current search or tag filters."}
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setRawSelectedTags(null);
              }}
              className="inline-flex items-center px-3.5 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:border-zinc-900 hover:bg-white text-xs font-medium text-zinc-800 cursor-pointer transition-colors"
            >
              {lang === "zh-Hant" ? "重設篩選條件" : "Reset filters"}
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border border-zinc-200/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] divide-y divide-zinc-100/90 overflow-hidden">
            {sortedNotes.map((note) => {
              const reviewDate = nextReviewDateByNote.get(note.id);
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(note.id);
                    setQuizOpen(false);
                    setEditingNote(false);
                    setEditError(null);
                  }}
                  className="w-full text-left px-6 py-4 hover:bg-zinc-50 transition-colors cursor-pointer flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 max-w-full space-y-1">
                    <div className="text-base font-semibold text-zinc-950 line-clamp-2 sm:line-clamp-none sm:truncate">
                      {note.title}
                    </div>
                    <div className="text-xs font-mono text-zinc-400 flex flex-wrap items-center gap-2">
                      <NoteKindLabel kind={note.kind} />
                      <span>{tagText(note.tags, lang, tagLabel(UNTAGGED_KEY, lang))}</span>
                      <span>·</span>
                      <span>{note.pattern === "A" ? "2ⁿ" : note.pattern === "B" ? "3ⁿ" : "FSRS"} · {note.interval_days}d</span>
                      <span>·</span>
                      <span>{getMasteryDotMeta(note.mastery_level ?? 0, lang).label}</span>
                      {note.status === "archived" && (
                        <>
                          <span>·</span>
                          <span className="text-zinc-500">{lang === "zh-Hant" ? "封存" : "Archived"}</span>
                        </>
                      )}
                      <span>·</span>
                      <span>Reps {note.repetitions}</span>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {reviewDate ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-zinc-950 text-white text-xs font-mono">
                        <Clock size={12} />
                        <span>{reviewDate}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-3 py-1 rounded-full border border-zinc-200 text-zinc-400 text-xs font-mono">
                        {lang === "zh-Hant" ? "未排程" : "Unscheduled"}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const dueRevisionTask = tasks
    .filter(
      (item) =>
        item.note_id === activeNote.id &&
        !item.is_completed &&
        !item.is_archived &&
        item.type !== "practice" &&
        item.scheduled_date <= todayStr,
    )
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || a.id - b.id)[0];
  const startStudy = () => {
    if (dueRevisionTask && onOpenRevisionTask) onOpenRevisionTask(dueRevisionTask);
    else setQuizOpen(true);
    setDrawerOpen(false);
  };
  const startLabel =
    dueRevisionTask && onOpenRevisionTask ? (lang === "zh-Hant" ? "開始複習" : "Start Review") : t.startQuiz;

  // --- FULL-WIDTH ARTICLE VIEW + LEFT HOVER UTILITY DRAWER ---
  return (
    <div className="relative min-h-[82vh]">
      {/* Subtle Left-Edge Hover Trigger Zone */}
      <div
        onMouseEnter={() => setDrawerOpen(true)}
        onClick={() => setDrawerOpen(true)}
        className="max-md:hidden fixed left-72 top-0 bottom-0 w-7 z-30 flex items-center justify-start group cursor-pointer"
        title={lang === "zh-Hant" ? "移入開啟複習工具列" : "Hover to open review dock"}
      >
        <div className="relative ml-1.5 px-1 py-4 rounded-r-lg bg-zinc-900/10 group-hover:bg-zinc-900 group-hover:text-white text-zinc-500 transition-all">
          <Menu size={14} />
          {activeRevisionForNote && (
            <span
              className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-zinc-950 ring-2 ring-white"
              title={
                lang === "zh-Hant"
                  ? `此筆記有待辦 Revision (${activeRevisionForNote.scheduled_date})`
                  : `Pending Revision (${activeRevisionForNote.scheduled_date})`
              }
            />
          )}
        </div>
      </div>

      {/* Left Hover Overlay Drawer (Priority Review Tasks + Note Tasks & Practices + Utilities) */}
      <div
        onMouseLeave={() => setDrawerOpen(false)}
        className={`max-md:hidden fixed left-72 top-0 bottom-0 w-80 z-40 bg-white/95 backdrop-blur-md border-r border-zinc-200 shadow-2xl p-6 flex flex-col justify-between transition-all duration-200 ease-out ${
          drawerOpen
            ? "opacity-100 translate-x-0 visible"
            : "opacity-0 -translate-x-4 invisible pointer-events-none"
        }`}
      >
        <div className="space-y-6 overflow-y-auto pr-1">
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setDrawerOpen(false);
            }}
            className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-600 hover:text-zinc-950 cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span>{lang === "zh-Hant" ? "返回筆記庫目錄" : "Back to Library Index"}</span>
          </button>

          {/* Section 1: Priority Review Tasks Queue (All notes needing review) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 font-semibold">
                {lang === "zh-Hant" ? "待辦複習" : "Due Reviews"}
              </div>
              <span className="text-[10px] font-mono text-zinc-400">{priorityTasks.length}</span>
            </div>
            {priorityTasks.length === 0 ? (
              <p className="text-xs text-zinc-400">
                {lang === "zh-Hant" ? "目前沒有今日或逾期的待辦複習任務。" : "No due or overdue review tasks."}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {priorityTasks.map((tk) => {
                  const isOverdue = tk.scheduled_date < todayStr;
                  const isCurrent = tk.note_id === activeNote.id;
                  return (
                    <button
                      key={tk.id}
                      type="button"
                      onClick={() => {
                        if (isCurrent && onOpenRevisionTask) {
                          onOpenRevisionTask(tk);
                        } else {
                          setSelectedId(tk.note_id);
                          setQuizOpen(false);
                          setEditingNote(false);
                          setEditError(null);
                        }
                        setDrawerOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                        isCurrent
                          ? "bg-zinc-950 text-white border-zinc-950"
                          : "bg-zinc-50 hover:bg-zinc-100 text-zinc-800 border-zinc-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold truncate">{tk.note_title}</div>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 ${
                            isCurrent
                              ? "bg-white text-zinc-950"
                              : "bg-zinc-950 text-white"
                          }`}
                        >
                          {isOverdue
                            ? lang === "zh-Hant"
                              ? "逾期"
                              : "Overdue"
                            : lang === "zh-Hant"
                              ? "今日"
                              : "Today"}
                        </span>
                      </div>
                      <div
                        className={`text-[11px] font-mono flex items-center gap-1 mt-0.5 ${
                          isCurrent ? "text-zinc-300" : "text-zinc-400"
                        }`}
                      >
                        <Clock size={10} />
                        <span>{tk.scheduled_date}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: This Note's Related Revisions & Practices */}
          <div className="space-y-2.5 pt-4 border-t border-zinc-200">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 font-semibold">
                {lang === "zh-Hant" ? "本篇排程" : "Schedule"}
              </div>
              <span className="text-[10px] font-mono text-zinc-400">{activeNoteTasks.length}</span>
            </div>
            {activeNoteTasks.length === 0 ? (
              <p className="text-xs text-zinc-400">
                {lang === "zh-Hant" ? "此筆記尚無排程或練習紀錄。" : "No tasks or practices yet."}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {activeNoteTasks.map((tk) => {
                  const typeLabel =
                    tk.type === "practice"
                      ? "Practice"
                      : tk.type === "new"
                        ? "New"
                        : `Revision #${tk.revision_number}`;
                  const statusLabel = tk.is_completed
                    ? lang === "zh-Hant"
                      ? "已完成"
                      : "Done"
                    : tk.scheduled_date <= todayStr
                      ? lang === "zh-Hant"
                        ? "已到期"
                        : "Due"
                      : lang === "zh-Hant"
                        ? "待辦"
                        : "Pending";
                  return (
                    <button
                      key={tk.id}
                      type="button"
                      onClick={() => {
                        if (onOpenRevisionTask) {
                          onOpenRevisionTask(tk);
                          setDrawerOpen(false);
                        }
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                        tk.is_completed
                          ? "bg-white border-zinc-200/80 text-zinc-500 hover:border-zinc-400"
                          : "bg-zinc-50 border-zinc-300 text-zinc-900 hover:border-zinc-950"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-semibold">{typeLabel}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            tk.is_completed
                              ? "bg-zinc-100 text-zinc-500"
                              : tk.scheduled_date <= todayStr
                                ? "bg-zinc-950 text-white"
                                : "bg-zinc-200 text-zinc-800"
                          }`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-zinc-400 mt-0.5 flex items-center gap-1">
                        <Clock size={10} />
                        <span>{tk.scheduled_date}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Utilities: Prev/Next + Quick Quiz + Copy Prompt */}
        <div className="pt-5 border-t border-zinc-200 space-y-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 font-semibold">
            {lang === "zh-Hant" ? "工具與導覽" : "Utilities"}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!prevNote}
              onClick={() => {
                if (prevNote) {
                  setSelectedId(prevNote.id);
                  setQuizOpen(false);
                  setEditingNote(false);
                  setEditError(null);
                }
              }}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-35 text-xs font-medium text-zinc-800 cursor-pointer"
            >
              <ChevronLeft size={14} />
              <span>{lang === "zh-Hant" ? "上一篇" : "Prev"}</span>
            </button>
            <button
              type="button"
              disabled={!nextNote}
              onClick={() => {
                if (nextNote) {
                  setSelectedId(nextNote.id);
                  setQuizOpen(false);
                  setEditingNote(false);
                  setEditError(null);
                }
              }}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-35 text-xs font-medium text-zinc-800 cursor-pointer"
            >
              <span>{lang === "zh-Hant" ? "下一篇" : "Next"}</span>
              <ChevronRight size={14} />
            </button>
          </div>

          <button
            type="button"
            onClick={startStudy}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
          >
            <Play size={13} />
            <span>{startLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setQuestionManagerOpen(true);
              setDrawerOpen(false);
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-900 bg-white hover:bg-zinc-950 hover:text-white text-zinc-950 text-xs font-medium cursor-pointer transition-colors"
          >
            <SlidersHorizontal size={14} />
            <span>{lang === "zh-Hant" ? "題庫" : "Question Bank"}</span>
          </button>

          <button
            type="button"
            onClick={() => handleCopyPrompt(activeNote)}
            title={lang === "zh-Hant" ? "複製整篇筆記和出題指令，貼到 ChatGPT 等 AI，它會考你並給回饋；結果不會記錄在 Mentorion" : "Copies the note with instructions. Paste it into an AI chat and it quizzes you; results are not recorded here"}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-medium cursor-pointer"
          >
            {copiedId === activeNote.id ? (
              <>
                <Check size={14} />
                <span>{t.copied}</span>
              </>
            ) : (
              <>
                <Copy size={13} />
                <span>{t.copyPrompt}</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={togglingArchive}
            onClick={() => void handleToggleArchive(activeNote)}
            title={
              lang === "zh-Hant"
                ? "封存：不排任務、不進題目池，排程保留；取消封存接著原本的進度"
                : "Archive: no tasks or quiz pool, schedule kept; unarchive resumes it"
            }
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 disabled:opacity-40 text-xs font-medium cursor-pointer transition-colors"
          >
            {activeNote.status === "archived" ? <ArchiveRestore size={13} /> : <Archive size={13} />}
            <span>
              {activeNote.status === "archived"
                ? lang === "zh-Hant"
                  ? "取消封存（回到複習中）"
                  : "Unarchive"
                : lang === "zh-Hant"
                  ? "封存筆記"
                  : "Archive note"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleDeleteNoteFromLibrary(activeNote)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 text-xs font-medium cursor-pointer transition-colors"
          >
            <Trash2 size={13} />
            <span>{lang === "zh-Hant" ? "移除筆記" : "Remove"}</span>
          </button>
        </div>
      </div>

      {/* Full-Width Distraction-Free Article Surface */}
      {phone && (
        <PhoneTopBar
          lang={lang}
          onBack={goBack}
          onMore={editingNote ? undefined : () => setMoreOpen(true)}
          action={!editingNote && <PhoneOutline articleRef={proseRef} lang={lang} />}
          className="-mx-4 -mt-[max(1rem,env(safe-area-inset-top))]"
        >
          <span className={`truncate text-sm font-semibold transition-opacity ${titleGone || editingNote ? "opacity-100" : "opacity-0"}`}>
            {editingNote ? (lang === "zh-Hant" ? "編輯筆記" : "Edit note") : activeNote.title}
          </span>
        </PhoneTopBar>
      )}
      <article className="phone-plain max-md:pt-5 max-w-4xl mx-auto rounded-2xl px-6 py-8 sm:px-8 sm:py-10 md:px-14 md:py-12 bg-white border border-zinc-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        {phone && !editingNote && (
          <div className="mt-5 mb-6 text-left">
            <h1 ref={titleRef} className="text-[25px] font-bold font-display leading-tight tracking-tight text-zinc-950">
              {activeNote.title}
            </h1>
            <p className="mt-2 flex items-center gap-2 overflow-hidden whitespace-nowrap text-xs text-zinc-500">
              <NoteKindLabel kind={activeNote.kind} />
              <span className={getMasteryDotMeta(activeNote.mastery_level ?? 0, lang).textClass}>
                {getMasteryDotMeta(activeNote.mastery_level ?? 0, lang).label}
              </span>
              <span className="truncate">{tagText(activeNote.tags, lang, tagLabel(UNTAGGED_KEY, lang))}</span>
            </p>
            <button
              type="button"
              onClick={startStudy}
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 text-sm font-medium text-white"
            >
              <Play size={15} />
              {startLabel}
            </button>
          </div>
        )}
        <div className="max-md:hidden pb-6 mb-8 border-b border-zinc-200/80">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setEditingNote(false);
                setEditError(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-900 cursor-pointer"
            >
              <ArrowLeft size={13} />
              <span>{lang === "zh-Hant" ? "返回筆記庫" : "Back to Library"}</span>
            </button>
            {previousNote && !editingNote && (
              <button
                type="button"
                onClick={() => {
                  setFollowed((prev) => prev.slice(0, -1));
                  setSelectedId(previousNote.id);
                }}
                className="inline-flex min-w-0 max-w-64 items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
              >
                <ChevronLeft size={13} className="shrink-0" />
                <span className="truncate">{previousNote.title}</span>
              </button>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {!editingNote && (
                <button
                  type="button"
                  onClick={() => setScheduleOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  <CalendarPlus size={12} />
                  <span>{lang === "zh-Hant" ? "加入任務" : "Add Task"}</span>
                </button>
              )}
              {activeNote.is_editable ? (
                !editingNote && (
                  <button
                    type="button"
                    onClick={() => startEditingNote(activeNote)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-400 text-xs font-medium text-zinc-800 transition-colors cursor-pointer"
                  >
                    <Pencil size={12} />
                    <span>{lang === "zh-Hant" ? "編輯筆記" : "Edit Note"}</span>
                  </button>
                )
              ) : (
                <span
                  title={
                    lang === "zh-Hant"
                      ? "此筆記來自外部唯讀資料庫（如 Nexus）；請於原系統修改後再同步更新"
                      : "Read-only external vault note; edit in its source vault and re-sync"
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200/80 text-[11px] font-medium text-zinc-500"
                >
                  <Lock size={11} />
                  <span>{lang === "zh-Hant" ? "唯讀（外部來源）" : "Read-only (External)"}</span>
                </span>
              )}
            </div>
          </div>

          <h1 className="text-3xl md:text-4xl font-bold font-display tracking-tight text-zinc-950">
            {activeNote.title}
          </h1>
          {!editingNote && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
              <NoteKindLabel kind={activeNote.kind} />
              <span className="mx-1 text-zinc-500">{lang === "zh-Hant" ? "標籤" : "Tags"}</span>
              {(activeNote.tags?.length ? activeNote.tags : [UNTAGGED_KEY]).map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700 font-medium"
                >
                  {tagLabel(tag, lang)}
                </span>
              ))}
            </div>
          )}
          <div className="text-xs font-mono text-zinc-500 flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-3">
            {activeRevisionForNote && (
              <button
                type="button"
                onClick={() => onOpenRevisionTask?.(activeRevisionForNote)}
                className="px-2 py-0.5 rounded-md bg-zinc-950 text-white font-sans font-medium cursor-pointer hover:bg-zinc-800 transition-colors"
                title={lang === "zh-Hant" ? "點擊開啟本次複習任務視窗" : "Open pending revision task"}
              >
                {lang === "zh-Hant"
                  ? `待辦 Revision · ${activeRevisionForNote.scheduled_date}`
                  : `Pending Revision · ${activeRevisionForNote.scheduled_date}`}
              </button>
            )}
            <span>
              {lang === "zh-Hant" ? "上次複習" : "Last Reviewed"}:{" "}
              <strong className="text-zinc-900">
                {activeNote.last_reviewed_at
                  ? activeNote.last_reviewed_at.slice(0, 10)
                  : "-"}
              </strong>
            </span>
            <span>·</span>
            <span>
              {lang === "zh-Hant" ? "下次排程" : "Next"}:{" "}
              <strong className="text-zinc-900">
                {activeNote.status === "archived"
                  ? lang === "zh-Hant"
                    ? "封存中"
                    : "Archived"
                  : nextReviewDateByNote.get(activeNote.id) || activeNote.next_review_date || "-"}
              </strong>
            </span>
            <span>·</span>
            <span>
              {lang === "zh-Hant" ? "系列累計完成" : "Completed"}{" "}
              <strong className="text-zinc-900">
                {activeNote.completed_tasks ?? activeNote.repetitions}
              </strong>
            </span>
            <span>·</span>
            <span className={getMasteryDotMeta(activeNote.mastery_level ?? 0, lang).textClass}>
              {lang === "zh-Hant" ? "熟練度" : "Mastery"}{" "}
              {getMasteryDotMeta(activeNote.mastery_level ?? 0, lang).label}
            </span>
            <span>·</span>
            <span>Interval {activeNote.interval_days}d</span>
          </div>
        </div>

        {editingNote && activeNote.is_editable ? (
          <form onSubmit={(e) => void handleSaveNoteEdit(e)} className="max-md:mt-5 space-y-5">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  {lang === "zh-Hant" ? "標題" : "Title"}
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm"
                />
              </div>
              <div className="flex items-start gap-3">
                <span className="shrink-0 pt-3 text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  {lang === "zh-Hant" ? "標籤" : "Tags"}
                </span>
                <div className="min-w-0 flex-1">
                  <TagPicker value={editTags} onChange={setEditTags} lang={lang} />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  {lang === "zh-Hant" ? "Markdown 內容" : "Markdown Content"}
                </label>
                <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setEditPreview(false)}
                    className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      !editPreview ? "bg-white text-zinc-950 shadow-xs" : "text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    {lang === "zh-Hant" ? "撰寫" : "Write"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditPreview(true)}
                    className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      editPreview ? "bg-white text-zinc-950 shadow-xs" : "text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    {lang === "zh-Hant" ? "預覽" : "Preview"}
                  </button>
                </div>
              </div>

              {!editPreview ? (
                <NoteTextarea
                  rows={18}
                  value={editContent}
                  onChange={setEditContent}
                  onAddImages={editImages.add}
                  lang={lang}
                  ariaLabel={lang === "zh-Hant" ? "Markdown 內容" : "Markdown content"}
                />
              ) : (
                <div
                  className="editorial-prose max-w-none min-h-[24rem] rounded-xl border border-zinc-200 bg-zinc-50/40 px-6 py-5"
                  dangerouslySetInnerHTML={{
                    __html:
                      editPreviewHtml ||
                      `<p style="color:var(--ed-text-muted)">${
                        lang === "zh-Hant" ? "（尚無內容可預覽）" : "(Nothing to preview)"
                      }</p>`,
                  }}
                />
              )}
            </div>

            {editError && (
              <div className="rounded-xl border border-zinc-900 bg-zinc-50 px-4 py-3 text-xs text-zinc-900">
                {editError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-100">
              <span className="text-[11px] font-mono text-zinc-400">
                {lang === "zh-Hant"
                  ? "儲存將同步更新本地 .md 與 SQLite，並完整保留 FSRS 排程與題庫。"
                  : "Updates local .md & SQLite while preserving the FSRS schedule and questions."}
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={cancelEditingNote}
                  className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-xs font-medium text-zinc-700 cursor-pointer"
                >
                  {lang === "zh-Hant" ? "取消" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
                >
                  {savingEdit && <Loader2 size={13} className="animate-spin" />}
                  <span>
                    {savingEdit
                      ? lang === "zh-Hant"
                        ? "儲存中..."
                        : "Saving..."
                      : lang === "zh-Hant"
                        ? "儲存變更"
                        : "Save Changes"}
                  </span>
                </button>
              </div>
            </div>
          </form>
        ) : (
          <NoteProse
            ref={proseRef}
            noteId={activeNote.id}
            html={renderedHtml}
            lang={lang}
            className={phone && opensWithTitle(activeNote.content, activeNote.title) ? "hide-title" : undefined}
            onClick={handleProseClick}
          />
        )}

        {!editingNote && backlinks.length > 0 && (
          <div className="mt-10 pt-6 border-t border-zinc-200/80">
            <h2 className="text-xs font-semibold text-zinc-500 mb-2.5">
              {lang === "zh-Hant" ? "連到這篇的筆記" : "Notes linking here"}
            </h2>
            <div className="flex flex-wrap gap-2">
              {backlinks.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => openLinkedNote(n.id)}
                  className="px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:border-zinc-900 text-xs text-left text-zinc-800 cursor-pointer"
                >
                  {n.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </article>

      <PhoneSheet
        open={phone && moreOpen}
        onClose={() => {
          setMoreOpen(false);
          setHistoryOpen(false);
        }}
        title={activeNote.title}
        lang={lang}
      >
        <SheetAction
          icon={<CalendarPlus size={17} />}
          label={lang === "zh-Hant" ? "加入任務" : "Add task"}
          onClick={() => {
            setMoreOpen(false);
            setScheduleOpen(true);
          }}
        />
        <SheetAction
          icon={activeNote.is_editable ? <Pencil size={17} /> : <Lock size={17} />}
          label={lang === "zh-Hant" ? "編輯筆記" : "Edit note"}
          detail={activeNote.is_editable ? undefined : lang === "zh-Hant" ? "唯讀（外部來源）" : "Read-only"}
          disabled={!activeNote.is_editable}
          onClick={() => {
            setMoreOpen(false);
            startEditingNote(activeNote);
          }}
        />
        <SheetAction
          icon={<SlidersHorizontal size={17} />}
          label={lang === "zh-Hant" ? "題庫" : "Question bank"}
          detail={String(activeNote.question_ids?.length ?? 0)}
          onClick={() => {
            setMoreOpen(false);
            setQuestionManagerOpen(true);
          }}
        />
        <SheetAction
          icon={<History size={17} />}
          label={lang === "zh-Hant" ? "排程與紀錄" : "Schedule and history"}
          detail={
            activeNote.status === "archived"
              ? lang === "zh-Hant"
                ? "封存中"
                : "Archived"
              : (nextReviewDateByNote.get(activeNote.id) ?? "-")
          }
          onClick={() => setHistoryOpen((open) => !open)}
        />
        {historyOpen && (
          <div className="mb-2 ml-8 border-l border-zinc-200 pl-4 text-sm">
            <p className="py-1.5 text-xs text-zinc-500">
              {lang === "zh-Hant" ? "上次複習 " : "Last reviewed "}
              {activeNote.last_reviewed_at?.slice(0, 10) ?? "-"} · {lang === "zh-Hant" ? "完成 " : "Done "}
              {activeNote.completed_tasks ?? activeNote.repetitions} · {lang === "zh-Hant" ? "間隔 " : "Interval "}
              {activeNote.interval_days}d
            </p>
            {activeNoteTasks.map((tk) => (
              <button
                key={tk.id}
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setHistoryOpen(false);
                  onOpenRevisionTask?.(tk);
                }}
                className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
              >
                <span>{tk.scheduled_date}</span>
                <span className={tk.is_completed ? "text-zinc-500" : "font-semibold"}>
                  {tk.is_completed ? (lang === "zh-Hant" ? "已完成" : "Done") : lang === "zh-Hant" ? "待辦" : "Pending"}
                </span>
              </button>
            ))}
          </div>
        )}
        <SheetAction
          icon={copiedId === activeNote.id ? <Check size={17} /> : <Copy size={17} />}
          label={copiedId === activeNote.id ? t.copied : t.copyPrompt}
          detail={lang === "zh-Hant" ? "貼到 ChatGPT 等" : "for ChatGPT etc."}
          onClick={() => handleCopyPrompt(activeNote)}
        />
        <SheetAction
          icon={activeNote.status === "archived" ? <ArchiveRestore size={17} /> : <Archive size={17} />}
          label={
            activeNote.status === "archived"
              ? lang === "zh-Hant"
                ? "取消封存"
                : "Unarchive"
              : lang === "zh-Hant"
                ? "封存筆記"
                : "Archive note"
          }
          disabled={togglingArchive}
          onClick={() => {
            setMoreOpen(false);
            void handleToggleArchive(activeNote);
          }}
        />
        <SheetAction
          danger
          icon={<Trash2 size={17} />}
          label={lang === "zh-Hant" ? "移除筆記" : "Remove note"}
          onClick={() => {
            setMoreOpen(false);
            handleDeleteNoteFromLibrary(activeNote);
          }}
        />
        <div className="mt-2 grid grid-cols-2 gap-2 border-t border-zinc-200 pt-3">
          {(
            [
              [prevNote, lang === "zh-Hant" ? "上一篇" : "Previous"],
              [nextNote, lang === "zh-Hant" ? "下一篇" : "Next"],
            ] as const
          ).map(([target, label]) => (
            <button
              key={label}
              type="button"
              disabled={!target}
              onClick={() => {
                if (!target) return;
                setMoreOpen(false);
                openNote(target.id);
              }}
              className="min-h-11 rounded-xl border border-zinc-300 text-sm font-medium disabled:opacity-35"
            >
              {label}
            </button>
          ))}
        </div>
      </PhoneSheet>

      {quizOpen && (
        <NoteQuizModal
          key={activeNote.id}
          note={activeNote}
          lang={lang}
          onPracticeLogged={onPracticeLogged}
          onClose={() => setQuizOpen(false)}
        />
      )}

      {scheduleOpen && (
        <ScheduleNoteModal
          note={activeNote}
          tasks={tasks}
          lang={lang}
          onScheduled={onNoteCreated}
          onClose={() => setScheduleOpen(false)}
        />
      )}

      {questionManagerOpen && (
        <QuestionBankManagerModal
          note={activeNote}
          lang={lang}
          onChanged={() => {
            void refreshUnlinkedCount();
            onNoteCreated();
          }}
          onClose={() => setQuestionManagerOpen(false)}
        />
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteNote)}
        title={lang === "zh-Hant" ? "從筆記庫移除筆記" : "Remove Note from Library"}
        message={
          pendingDeleteNote
            ? lang === "zh-Hant"
              ? `確定要從筆記庫移除「${pendingDeleteNote.title}」及其待辦排程嗎？既有題目會自動保留在「題庫」並標為未連結，日後可重新連結（外部原始檔案不會被刪除）。`
              : `Remove "${pendingDeleteNote.title}" and its pending tasks from Library? Its questions stay in the Question Bank as unlinked, ready to relink later (external Markdown files are never deleted).`
            : ""
        }
        confirmLabel={lang === "zh-Hant" ? "確認移除" : "Remove"}
        cancelLabel={lang === "zh-Hant" ? "取消" : "Cancel"}
        destructive
        busy={deletingNote}
        onConfirm={confirmDeleteNoteFromLibrary}
        onCancel={() => {
          if (!deletingNote) setPendingDeleteNote(null);
        }}
      />
    </div>
  );
}
