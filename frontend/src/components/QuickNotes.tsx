import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, NotebookPen, Pencil, Pin, Plus, Search, Trash2, X } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { SYNCED_EVENT } from "../offline/mentorion";
import { readApiError } from "../utils/apiError";
import { renderMentorionMarkdown } from "../utils/markdown";
import { useKeyboardInset } from "../hooks/useKeyboardInset";
import { usePhone } from "../hooks/usePhone";
import { ModalShell } from "./ModalShell";

interface QuickNote {
  id: number;
  title: string;
  content: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

interface Draft {
  title: string;
  content: string;
  pinned: boolean;
  baseTitle: string;
  baseContent: string;
}

type NoteId = number | "new";

interface QuickNotesProps {
  open: boolean;
  lang: MentorionLang;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  onClose: () => void;
}

const COPY = {
  "zh-Hant": {
    heading: "快速筆記",
    create: "新增筆記",
    all: "所有筆記",
    search: "搜尋筆記...",
    close: "關閉筆記",
    pin: "釘選筆記",
    unpin: "取消釘選",
    pinned: "已釘選",
    remove: "刪除筆記",
    confirmRemove: (title: string) => `要永久刪除「${title}」嗎？`,
    unsaved: "尚未儲存",
    loading: "載入筆記中...",
    empty: "還沒有筆記。",
    emptyHint: "記下還不需要排進複習的想法。",
    noMatch: "沒有符合的筆記。",
    noContent: "這則筆記沒有內容。",
    title: "標題（可以不填）",
    content: "用 Markdown 寫筆記...",
    needsText: "先寫一點內容再儲存。",
    hint: "支援 Markdown 與 LaTeX · ⌘S / Ctrl+S 儲存",
    conflict: "這則筆記已在別處修改。請先複製你的內容，取消編輯並重新開啟筆記，即可看到最新版本。",
    failed: "操作失敗，請確認後端是否正在執行。",
    edit: "編輯",
    cancel: "取消",
    save: "儲存",
    saving: "儲存中...",
  },
  en: {
    heading: "Quick Notes",
    create: "New note",
    all: "All notes",
    search: "Search notes...",
    close: "Close notes",
    pin: "Pin note",
    unpin: "Unpin note",
    pinned: "Pinned",
    remove: "Delete note",
    confirmRemove: (title: string) => `Delete "${title}" permanently?`,
    unsaved: "Unsaved",
    loading: "Loading notes...",
    empty: "No notes yet.",
    emptyHint: "Jot down ideas that do not need a review schedule yet.",
    noMatch: "No matching notes.",
    noContent: "This note is empty.",
    title: "Title (optional)",
    content: "Write in Markdown...",
    needsText: "Write something before saving.",
    hint: "Markdown and LaTeX · ⌘S / Ctrl+S to save",
    conflict:
      "This note was changed elsewhere. Copy your text, cancel editing and reopen the notes to see the latest version.",
    failed: "That did not work. Check that the backend is running.",
    edit: "Edit",
    cancel: "Cancel",
    save: "Save",
    saving: "Saving...",
  },
} as const;

const ICON_BUTTON =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-40 cursor-pointer";
const PLAIN_BUTTON =
  "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-40 cursor-pointer";
const PRIMARY_BUTTON =
  "inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-40 cursor-pointer";

const isDirty = (draft: Draft | undefined) =>
  !!draft && (draft.title !== draft.baseTitle || draft.content !== draft.baseContent);

const sortNotes = (notes: QuickNote[]) =>
  [...notes].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at) || b.id - a.id,
  );

const previewOf = (source: string) =>
  source
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/\$\$[\s\S]+?\$\$|\$(?![\s$])[^\n$]+?(?<!\s)\$(?!\d)/g, "…")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+](?: \[[ xX]\])?|\d+\.)\s+/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

/** A note without a title is named after its first line. */
const titleFrom = (content: string) =>
  previewOf(content.split("\n").find((line) => previewOf(line)) ?? "").slice(0, 60);

/**
 * Quick notes over the current view. The component stays mounted while closed,
 * so unsaved drafts survive closing the window and changing views.
 */
export function QuickNotes({ open, lang, authFetch, onClose }: QuickNotesProps) {
  const t = COPY[lang];
  const [notes, setNotes] = useState<QuickNote[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<NoteId, Draft>>>({});
  const [selectedId, setSelectedId] = useState<NoteId | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  /** Goes up when a change starts and when it ends, so a list asked for before that is not used. */
  const changes = useRef(0);
  const phone = usePhone();
  const keyboard = useKeyboardInset(open && phone);

  const request = useCallback(
    async (path = "", method = "GET", body?: unknown) => {
      const res = await authFetch(`/api/quick-notes${path}`, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }).catch(() => null);
      if (!res) throw new Error(t.failed);
      if (res.status === 409) throw new Error(t.conflict);
      if (!res.ok) throw new Error(readApiError(await res.json().catch(() => null), t.failed).message);
      return res.status === 204 ? null : res.json();
    },
    [authFetch, t],
  );

  useEffect(() => {
    if (!open) return;
    let current = true;
    const load = (): Promise<void> => {
      const before = changes.current;
      return request()
        .then((list: QuickNote[]) => {
          if (!current) return;
          if (before !== changes.current) return load();
          setNotes(sortNotes(list));
          setLoaded(true);
          setError(null);
        })
        .catch((err: Error) => {
          if (current) setError(err.message);
        });
    };
    void load();
    window.addEventListener(SYNCED_EVENT, load);
    return () => {
      current = false;
      window.removeEventListener(SYNCED_EVENT, load);
    };
  }, [open, request]);

  const hasUnsaved = Object.values(drafts).some(isDirty);
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  const [wasOpen, setWasOpen] = useState(false);
  const [openedFrom, setOpenedFrom] = useState<Element | null>(null);

  // Move focus into the window, and back to where it was afterwards.
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    // On a phone the text field already has it, and with it the keyboard.
    if (!phone || !panel?.contains(document.activeElement)) panel?.focus();
    return () => {
      if (openedFrom instanceof HTMLElement && openedFrom.isConnected) openedFrom.focus();
    };
  }, [open, phone, openedFrom]);

  const setDraft = (id: NoteId, draft: Draft | undefined) =>
    setDrafts((all) => ({ ...all, [id]: draft }));

  const selectionExists =
    selectedId !== null && (!!drafts[selectedId] || notes.some((n) => n.id === selectedId));
  const activeId: NoteId | null = selectionExists
    ? selectedId
    : (notes[0]?.id ?? (drafts.new ? "new" : null));
  const draft = activeId === null ? undefined : drafts[activeId];
  const note = notes.find((n) => n.id === activeId) ?? null;
  const pinned = note?.pinned ?? draft?.pinned ?? false;

  const visibleNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? notes.filter((n) => `${n.title}\n${n.content}`.toLowerCase().includes(q)) : notes;
  }, [notes, query]);

  const noteContent = open && !draft ? (note?.content ?? "") : "";
  const html = useMemo(
    () => (noteContent.trim() ? renderMentorionMarkdown(noteContent) : ""),
    [noteContent],
  );

  const select = (id: NoteId) => {
    if (activeId !== null && activeId !== id && draft && !isDirty(draft)) setDraft(activeId, undefined);
    setSelectedId(id);
    setDetailOpen(true);
    setConfirmingDelete(false);
    setError(null);
  };

  const startNew = () => {
    select("new");
    // Resume an unfinished new note instead of overwriting it.
    if (!drafts.new) {
      setDraft("new", { title: "", content: "", pinned: false, baseTitle: "", baseContent: "" });
    }
  };

  const startEditing = (target: QuickNote) => {
    setSelectedId(target.id);
    setError(null);
    setDraft(target.id, {
      title: target.title,
      content: target.content,
      pinned: target.pinned,
      baseTitle: target.title,
      baseContent: target.content,
    });
  };

  // On a phone it opens on an empty note, ready to type; the list is one tap away.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpenedFrom(document.activeElement);
    if (open && phone) startNew();
  }

  const discard = (id: NoteId) => {
    setDraft(id, undefined);
    setError(null);
    if (id === "new") setDetailOpen(false);
  };

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    changes.current++;
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.failed);
    } finally {
      changes.current++;
      setBusy(false);
    }
  };

  const replaceNote = (next: QuickNote) =>
    setNotes((all) => sortNotes([next, ...all.filter((n) => n.id !== next.id)]));

  const save = () => {
    if (!draft || activeId === null || !isDirty(draft)) return;
    const title = draft.title.trim() || titleFrom(draft.content);
    if (!title) {
      setError(t.needsText);
      return;
    }
    void run(async () => {
      const { content, baseContent } = draft;
      const saved: QuickNote =
        activeId === "new"
          ? await request("", "POST", { title, content, pinned: draft.pinned })
          : await request(`/${activeId}`, "PATCH", { title, content, base_content: baseContent });
      replaceNote(saved);
      setDraft(activeId, undefined);
      setSelectedId((current) => (current === null || current === activeId ? saved.id : current));
    });
  };

  const togglePin = () => {
    if (!note) {
      if (draft) setDraft("new", { ...draft, pinned: !draft.pinned });
      return;
    }
    // Select it explicitly so the same note stays open when pinning reorders the list.
    setSelectedId(note.id);
    void run(async () => replaceNote(await request(`/${note.id}`, "PATCH", { pinned: !note.pinned })));
  };

  const remove = (target: QuickNote) =>
    void run(async () => {
      await request(`/${target.id}`, "DELETE");
      setNotes((all) => all.filter((n) => n.id !== target.id));
      setDraft(target.id, undefined);
      setConfirmingDelete(false);
      setDetailOpen(false);
    });

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      // Handled here so a window underneath does not close as well.
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (confirmingDelete) setConfirmingDelete(false);
      else onClose();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      save();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const focusable = [
      ...panelRef.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]",
      ),
    ].filter((el) => el.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const current = document.activeElement;
    if (e.shiftKey && (current === first || current === panelRef.current)) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && current === last) {
      e.preventDefault();
      first?.focus();
    }
  };

  // Stored times are UTC without an offset.
  const formatDate = (iso: string) =>
    new Date(`${iso}Z`).toLocaleDateString(lang === "en" ? "en-GB" : "zh-TW");

  const renderItem = (id: NoteId, title: string, preview: string, meta: string, unsaved: boolean, isPinned: boolean) => (
    <button
      key={id}
      type="button"
      aria-current={activeId === id}
      onClick={() => select(id)}
      className={`flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
        activeId === id ? "bg-zinc-100" : "hover:bg-zinc-50"
      }`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-[15px] font-medium text-zinc-900">{title}</span>
        {isPinned && <Pin size={13} fill="currentColor" className="shrink-0 text-zinc-700" aria-label={t.pinned} />}
      </span>
      {preview && <span className="truncate text-[13px] text-zinc-600">{preview}</span>}
      <span className={`text-[13px] ${unsaved ? "text-amber-700" : "text-zinc-500"}`}>{meta}</span>
    </button>
  );

  const mainActions = draft && activeId !== null ? (
    <>
      {/* On a phone an empty new note has nothing to cancel; × closes it. */}
      {(!phone || activeId !== "new" || isDirty(draft)) && (
        <button type="button" onClick={() => discard(activeId)} disabled={busy} className={PLAIN_BUTTON}>
          {t.cancel}
        </button>
      )}
      <button type="button" onClick={save} disabled={busy || !isDirty(draft)} className={PRIMARY_BUTTON}>
        {busy ? t.saving : t.save}
      </button>
    </>
  ) : note && (
    <button type="button" onClick={() => startEditing(note)} className={`${PLAIN_BUTTON} border border-zinc-200`}>
      <Pencil size={15} /> {t.edit}
    </button>
  );
  const phoneDetail = phone && detailOpen;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      tier="nested"
      ariaLabelledBy="quick-notes-title"
      backdropClassName="phone-sheet fixed inset-0 z-[65] flex items-center justify-center bg-zinc-950/45 max-md:items-end md:backdrop-blur-[2px] md:p-6"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        style={phone ? { height: `min(72dvh, calc(100dvh - ${keyboard}px - 1.5rem))`, marginBottom: keyboard } : undefined}
        className="flex w-full flex-col overflow-hidden bg-white outline-none max-md:rounded-t-2xl max-md:pb-[env(safe-area-inset-bottom)] md:h-[min(760px,100%)] md:max-w-[1040px] md:rounded-2xl md:border md:border-zinc-200 md:shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 py-3 pl-5 pr-3 max-md:gap-1 max-md:py-2">
          <h2 id="quick-notes-title" className={phoneDetail ? "sr-only" : "font-display text-lg font-bold text-zinc-900"}>
            {t.heading}
          </h2>
          {phoneDetail && (
            <>
              <button type="button" onClick={() => setDetailOpen(false)} className={`${PLAIN_BUTTON} -ml-3 mr-auto`}>
                <ArrowLeft size={16} /> {t.all}
              </button>
              {mainActions}
            </>
          )}
          <button type="button" onClick={onClose} className={ICON_BUTTON} aria-label={t.close} title={t.close}>
            <X size={20} />
          </button>
        </div>

        {/* A phone starts writing at once; only the list has to wait. */}
        {!loaded && !(phoneDetail && draft) ? (
          <p role={error ? "alert" : "status"} className="p-6 text-sm text-zinc-600">
            {error ?? t.loading}
          </p>
        ) : (
          <div className="flex min-h-0 flex-1">
            <aside
              aria-label={t.heading}
              className={`w-full min-h-0 flex-col md:flex md:w-72 md:shrink-0 md:border-r md:border-zinc-200 ${
                detailOpen ? "hidden" : "flex"
              }`}
            >
              <div className="flex items-center gap-1.5 p-3">
                <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-zinc-200 px-2.5 py-2 text-zinc-500 focus-within:border-zinc-400">
                  <Search size={15} aria-hidden="true" className="shrink-0" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t.search}
                    aria-label={t.search}
                    className="w-full min-w-0 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-500"
                  />
                </label>
                <button type="button" onClick={startNew} className={ICON_BUTTON} aria-label={t.create} title={t.create}>
                  <Plus size={18} />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
                {drafts.new && (!phone || isDirty(drafts.new)) &&
                  renderItem("new", drafts.new.title.trim() || t.create, "", t.unsaved, true, drafts.new.pinned)}
                {visibleNotes.map((n) => {
                  const unsaved = isDirty(drafts[n.id]);
                  return renderItem(
                    n.id,
                    n.title,
                    previewOf(n.content),
                    unsaved ? t.unsaved : formatDate(n.updated_at),
                    unsaved,
                    n.pinned,
                  );
                })}
                {visibleNotes.length === 0 && (notes.length > 0 || !drafts.new) && (
                  <p className="px-3 py-2 text-sm text-zinc-500">{notes.length > 0 ? t.noMatch : t.empty}</p>
                )}
              </div>
            </aside>

            <section className={`min-h-0 min-w-0 flex-1 flex-col md:flex ${detailOpen ? "flex" : "hidden"}`}>
              {activeId === null ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-zinc-600">
                  <NotebookPen size={30} aria-hidden="true" />
                  <p>{t.emptyHint}</p>
                  <button type="button" onClick={startNew} className={PRIMARY_BUTTON}>
                    <Plus size={16} /> {t.create}
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2 px-5 pb-1 pt-2 max-md:pr-3 md:gap-4 md:pb-2 md:pl-7 md:pr-4 md:pt-3">
                    {draft ? (
                      <input
                        key={activeId}
                        value={draft.title}
                        maxLength={200}
                        readOnly={busy}
                        autoFocus={activeId === "new" && !phone}
                        placeholder={t.title}
                        aria-label={t.title}
                        onChange={(e) => setDraft(activeId, { ...draft, title: e.target.value })}
                        className="min-w-0 flex-1 border-b border-zinc-300 max-md:border-transparent bg-transparent py-1 text-xl font-semibold text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-zinc-900"
                      />
                    ) : (
                      <h3 className="min-w-0 flex-1 py-1 text-xl font-semibold text-zinc-900 [overflow-wrap:anywhere]">
                        {note?.title}
                      </h3>
                    )}
                    <div className="flex shrink-0 items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={togglePin}
                        disabled={busy}
                        aria-pressed={pinned}
                        aria-label={pinned ? t.unpin : t.pin}
                        title={pinned ? t.unpin : t.pin}
                        className={ICON_BUTTON}
                      >
                        <Pin size={16} fill={pinned ? "currentColor" : "none"} />
                      </button>
                      {note && (
                        <button
                          type="button"
                          onClick={() => setConfirmingDelete(true)}
                          disabled={busy}
                          aria-label={t.remove}
                          title={t.remove}
                          className={ICON_BUTTON}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                      {!phone && mainActions}
                    </div>
                  </div>

                  {confirmingDelete && note && (
                    <div
                      role="alertdialog"
                      aria-label={t.remove}
                      className="mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 md:ml-7 md:mr-4"
                    >
                      <span className="[overflow-wrap:anywhere]">{t.confirmRemove(note.title)}</span>
                      <span className="flex gap-1">
                        <button type="button" autoFocus onClick={() => setConfirmingDelete(false)} className={PLAIN_BUTTON}>
                          {t.cancel}
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(note)}
                          disabled={busy}
                          className="rounded-lg bg-red-700 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-red-800 disabled:opacity-40 cursor-pointer"
                        >
                          {t.remove}
                        </button>
                      </span>
                    </div>
                  )}
                  {error && (
                    <p role="alert" className="mx-5 mb-2 text-sm text-red-700 md:ml-7">
                      {error}
                    </p>
                  )}

                  {draft ? (
                    <>
                      <textarea
                        // Coming back from the list on a phone focuses it again.
                        key={`${activeId}-content-${phoneDetail}`}
                        value={draft.content}
                        readOnly={busy}
                        autoFocus={activeId !== "new" || phone}
                        placeholder={t.content}
                        aria-label={t.content}
                        onChange={(e) => setDraft(activeId, { ...draft, content: e.target.value })}
                        className="min-h-0 w-full flex-1 resize-none bg-transparent px-5 py-2 text-base leading-relaxed text-zinc-900 outline-none placeholder:text-zinc-400 md:px-7"
                      />
                      {!phone && (
                        <p className="shrink-0 border-t border-zinc-200 px-7 py-2.5 text-[13px] text-zinc-500">{t.hint}</p>
                      )}
                    </>
                  ) : html ? (
                    <div
                      className="editorial-prose min-h-0 flex-1 overflow-y-auto px-5 pb-7 pt-2 [overflow-wrap:anywhere] md:px-7 [&>:first-child]:mt-0"
                      dangerouslySetInnerHTML={{ __html: html }}
                    />
                  ) : (
                    <p className="px-5 py-2 text-sm text-zinc-500 md:px-7">{t.noContent}</p>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
