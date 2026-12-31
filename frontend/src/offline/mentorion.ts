/**
 * What offline use means for Mentorion (docs/specs/phone-access-spec.md §2-§4). On a device that turned it on, the
 * requests below are answered from the stored snapshot plus what was done since; everything else goes to the computer.
 * Schedules are never computed here: only the backend knows them (§3).
 */
import type { DailyModeStatus, Note, QuestionMasteryItem, QuizQuestion, StatsResponse, Task } from "../types";
import type { TagCatalog } from "../utils/tags";
import { readApiError } from "../utils/apiError";
import { toLocalDateStr } from "../utils/date";
import { isFillInBlankCorrect } from "../utils/quizSelection";
import { applyQuickNoteOps, savedNote, type QuickNote, type QuickNoteOp } from "./quickNotes";
import { OfflineStore, type Attachment, type SyncReply } from "./store";

/** Same number as `backend/app/schemas/sync.py` (checked by test_sync.py). */
export const SYNC_VERSION = 1;
/** Fired after a sync. */
export const SYNCED_EVENT = "mentorion-synced";
export interface SyncedDetail {
  /** Records the computer already had, or whose task or question is gone. */
  skipped: number;
  /** Quick notes changed on both sides; nothing was overwritten. */
  conflicts: number;
}

type AttemptPayload = {
  question_id: string;
  note_id?: number | null;
  is_correct?: boolean | null;
  mastery_rating?: number | null;
  update_only?: boolean;
};
type Op = { at: string } & (
  | { kind: "attempt"; payload: AttemptPayload }
  | { kind: "accept_blanks"; question_id: string; user_blanks: string[] }
  | { kind: "complete_task"; task_id: number; title: string; payload: { rating?: number } }
  | { kind: "practice_log"; payload: Record<string, unknown> }
  | QuickNoteOp
);

interface Library {
  note_contents: Record<string, string>;
  questions: QuizQuestion[];
  pictures: Attachment[];
}
interface State {
  notes: Omit<Note, "content">[];
  tasks: Omit<Task, "note_content">[];
  stats: StatsResponse;
  daily_mode: DailyModeStatus;
  tags: TagCatalog;
  mastery: Record<string, QuestionMasteryItem & { note_id: number | null }>;
  highlights: Record<string, unknown[]>;
  variable_questions: QuizQuestion[];
  /** Missing in a snapshot from a computer that does not accept quick notes yet. */
  quick_notes?: QuickNote[];
}
interface Reply extends SyncReply<Library, State> {
  skipped: { reason: string; title: string }[];
}
type View = { library: Library; state: State; ops: Op[] };

const nativeFetch = window.fetch.bind(window);
const HELLO_MS = 6_000;
const READ_MS = 20_000;
const SYNC_MS = 90_000;

const isLocalPage = () => /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const zh = () => localStorage.getItem("mentorion-lang") !== "en";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

/** Fetches from the computer; `undefined` when it does not answer (asleep, app not running, no network). */
async function reach(input: RequestInfo | URL, init: RequestInit = {}, ms?: number): Promise<Response | undefined> {
  const signals = [init.signal, ms ? AbortSignal.timeout(ms) : undefined].filter((s) => s instanceof AbortSignal);
  try {
    const res = await nativeFetch(input, { ...init, signal: signals.length ? AbortSignal.any(signals) : undefined });
    // The proxy's own errors; the backend's are JSON (docs/specs/phone-access-spec.md §1).
    const fromProxy = res.status >= 500 && !(res.headers.get("content-type") ?? "").includes("json");
    return fromProxy ? undefined : res;
  } catch (err) {
    if (init.signal?.aborted) throw err;
    return undefined;
  }
}

function syncHeaders(): HeadersInit {
  const token = localStorage.getItem("mentorion_token");
  return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export const offline = new OfflineStore<Library, State, Op, Reply>({
  name: "mentorion",
  version: SYNC_VERSION,
  hello: async () => {
    const res = await reach("/api/sync", { headers: syncHeaders(), cache: "no-store" }, HELLO_MS);
    // Too many requests passes by itself: try again later.
    if (!res || res.status === 429) return undefined;
    return (await res.json().catch(() => ({}))) as { version?: number };
  },
  push: async (body, onAnswer) => {
    const res = await reach("/api/sync", { method: "POST", headers: syncHeaders(), body: JSON.stringify(body) }, SYNC_MS);
    if (!res || res.status === 429) return undefined;
    if (res.ok) onAnswer();
    try {
      const data = (await res.json()) as Reply;
      return {
        status: res.status,
        body: res.ok ? data : { ...data, detail: readApiError(data, `HTTP ${res.status}`).message },
      };
    } catch {
      // The reply broke off halfway: the same batch is sent again.
      return undefined;
    }
  },
  attachments: (library) => library.pictures,
  fetchAttachment: (url) => nativeFetch(url, { signal: AbortSignal.timeout(READ_MS) }),
});

// --- Reading the snapshot ----------------------------------------------------------------------------------------

const localIso = (d = new Date()) => {
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  return `${toLocalDateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
};

function dayAfter(at: string): string {
  const d = new Date(at);
  d.setDate(d.getDate() + 1);
  return toLocalDateStr(d);
}

/** Mastery after the pending operations: wrong → again tomorrow, right → waits for the backend's date. */
function masteryOf({ state, ops }: View): State["mastery"] {
  const map = { ...state.mastery };
  for (const op of ops) {
    if (op.kind === "accept_blanks") {
      const m = map[op.question_id];
      if (m && !m.pending_sync) map[op.question_id] = { ...m, correct_count: m.correct_count + 1, pending_sync: true };
    }
    if (op.kind !== "attempt") continue;
    const { question_id: id, note_id = null, is_correct, mastery_rating, update_only } = op.payload;
    const right = typeof mastery_rating === "number" ? mastery_rating >= 3 : is_correct;
    const m = map[id] ?? {
      mastery_score: 0,
      attempts: 0,
      correct_count: 0,
      last_practiced_at: null,
      next_review_date: null,
      note_id,
    };
    map[id] = {
      ...m,
      attempts: m.attempts + (update_only ? 0 : 1),
      correct_count: m.correct_count + (right && !update_only ? 1 : 0),
      last_practiced_at: op.at,
      next_review_date: right ? m.next_review_date : dayAfter(op.at),
      pending_sync: Boolean(right),
    };
  }
  return map;
}

function addBlanks(q: QuizQuestion, userBlanks: string[]): { question: QuizQuestion; added: string[] } {
  // Numbers of a parameterized question are not saved as answers (append_blank_aliases in the backend).
  if (!q.blanks || q.variables) return { question: q, added: [] };
  const added: string[] = [];
  const blanks = q.blanks.map((expected, i) => {
    const user = (userBlanks[i] ?? "").replaceAll("|", "").trim();
    if (!user || isFillInBlankCorrect(user, expected)) return expected;
    added.push(user);
    return `${expected}|${user}`;
  });
  return { question: { ...q, blanks }, added };
}

function questionsOf({ library, state, ops }: View): Map<string, QuizQuestion> {
  const map = new Map([...library.questions, ...state.variable_questions].map((q) => [q.id ?? "", q]));
  for (const op of ops) {
    const q = op.kind === "accept_blanks" ? map.get(op.question_id) : undefined;
    if (q && op.kind === "accept_blanks") map.set(op.question_id, addBlanks(q, op.user_blanks).question);
  }
  return map;
}

const notesOf = ({ library, state }: View): Note[] =>
  state.notes.map((n) => ({ ...n, content: library.note_contents[n.id] ?? "" }));

function tasksOf({ library, state, ops }: View): Task[] {
  const finished = new Map(ops.flatMap((op) => (op.kind === "complete_task" ? [[op.task_id, op] as const] : [])));
  return state.tasks.map((t) => {
    const op = finished.get(t.id);
    const task: Task = { ...t, note_content: library.note_contents[t.note_id] ?? "" };
    return op ? { ...task, is_completed: 1, completed_at: op.at, user_rating: op.payload.rating ?? null } : task;
  });
}

const unlinked = (questions: Iterable<QuizQuestion>) => [...questions].filter((q) => !q.note_ids?.length);

/** Same selection as `POST /quiz/pool`. */
function poolOf(view: View, body: { note_ids?: number[]; question_ids?: string[]; include_unlinked?: boolean; tags?: string[] }) {
  const questions = questionsOf(view);
  const notes = new Map(view.state.notes.map((n) => [n.id, n]));
  const scheduled = new Set(
    tasksOf(view).filter((t) => !t.is_completed && !t.is_archived && t.type !== "practice").map((t) => t.note_id),
  );
  const items = new Map<string, QuizQuestion>();
  const add = (q: QuizQuestion | undefined, owner: Omit<Note, "content"> | undefined, hasRevision: boolean) => {
    if (!q?.id || items.has(q.id)) return;
    const ids = (q.note_ids ?? []).filter((id) => notes.has(id));
    items.set(q.id, {
      ...q,
      note_ids: ids,
      linked_note_titles: ids.map((id) => notes.get(id)?.title ?? ""),
      owner_note_id: owner?.id ?? null,
      owner_note_title: owner?.title ?? q.former_note_title,
      owner_note_pattern: owner && hasRevision ? owner.pattern : "C",
      owner_has_revision: hasRevision,
    });
  };
  if (body.question_ids?.length) {
    for (const id of body.question_ids) {
      const q = questions.get(id);
      add(q, q?.note_ids?.map((n) => notes.get(n)).find(Boolean), false);
    }
  } else {
    const wanted = body.note_ids?.length ? new Set(body.note_ids) : undefined;
    if (wanted || !body.include_unlinked) {
      for (const note of [...notes.values()].sort((a, b) => a.id - b.id)) {
        if (note.status === "archived" || (wanted && !wanted.has(note.id))) continue;
        for (const id of note.question_ids ?? []) add(questions.get(id), note, scheduled.has(note.id));
      }
    }
    if (body.include_unlinked) for (const q of unlinked(questions.values())) add(q, undefined, false);
  }
  const tags = new Set(body.tags ?? []);
  const picked = [...items.values()].filter(
    (q) => !tags.size || (q.tags?.length ? q.tags : ["__untagged__"]).some((t) => tags.has(t)),
  );
  return { questions: picked, mastery: masteryOf(view), total: picked.length };
}

// --- Answering requests ------------------------------------------------------------------------------------------

/** Quick notes as `/quick-notes` answers them. Their ids are only valid on this device (see quickNotes.ts). */
async function answerQuickNote(method: string, id: number | undefined, view: View, body: Record<string, unknown>, at: string) {
  const notes = applyQuickNoteOps(view.state.quick_notes ?? [], view.ops);
  const store = (op: QuickNoteOp) => offline.append([{ ...op, at }], "soon");
  if (method === "GET") return json(notes);
  if (method === "POST") {
    const { op, note } = savedNote(undefined, body);
    await store(op);
    return json(note, 201);
  }
  const note = notes.find((n) => n.id === id);
  if (!note) return json({ detail: zh() ? "找不到這則筆記，可能已經刪除。" : "This note is gone; it may have been deleted." }, 404);
  if (method === "DELETE") {
    await store({ kind: "quick_note_delete", created_at: note.created_at, title: note.title, base_content: note.content });
    return new Response(null, { status: 204 });
  }
  if (typeof body.base_content === "string" && body.base_content !== note.content) return json({ detail: "changed" }, 409);
  if (typeof body.content !== "string" && typeof body.title !== "string") {
    const pinned = Boolean(body.pinned);
    await store({ kind: "quick_note_pin", created_at: note.created_at, pinned });
    return json({ ...note, pinned });
  }
  const saved = savedNote(note, body);
  await store(saved.op);
  return json(saved.note);
}

/** The local answer, or `undefined` when only the computer can answer. */
async function answer(method: string, url: URL, body: Record<string, unknown>): Promise<Response | undefined> {
  const route = `${method} ${url.pathname.replace(/^\/api/, "")}`;
  const query = url.searchParams;
  const taskId = /^POST \/tasks\/(\d+)\/complete$/.exec(route)?.[1];
  const blanksId = /^POST \/questions\/([^/]+)\/blanks\/accept$/.exec(route)?.[1];
  const highlightsOf = /^GET \/library\/notes\/(\d+)\/highlights$/.exec(route)?.[1];
  const quickNote = /^(GET|POST|PATCH|DELETE) \/quick-notes(?:\/(-?\d+))?$/.exec(route);
  const known =
    quickNote ||
    (taskId && !("gcalEventId" in body)) ||
    blanksId ||
    highlightsOf ||
    [
      "GET /notes",
      "GET /tasks",
      "GET /stats",
      "GET /daily-mode",
      "GET /tags",
      "GET /questions/mastery",
      "GET /questions/unlinked",
      "POST /quiz/load",
      "POST /quiz/pool",
      "POST /questions/attempt",
      "POST /questions/attempts/batch",
      "POST /tasks/practice-log",
    ].includes(route);
  if (!known) return undefined;
  const writes = Boolean(taskId || blanksId || (quickNote && method !== "GET")) || /attempt|practice-log/.test(route);
  const view = await offline.view(!writes);
  if (!view) return undefined;
  const at = localIso();

  if (quickNote) {
    // An older backend would refuse the whole batch, study records included: let it answer directly.
    if (!view.state.quick_notes) return undefined;
    return answerQuickNote(method, quickNote[2] ? Number(quickNote[2]) : undefined, view, body, at);
  }

  if (highlightsOf) return json(view.state.highlights[highlightsOf] ?? []);
  if (taskId) {
    const task = tasksOf(view).find((t) => t.id === Number(taskId));
    if (!task) return undefined;
    // A second tap must not count twice.
    if (task.is_completed) return json({ success: true });
    const payload = body as { rating?: number };
    await offline.append([{ kind: "complete_task", at, task_id: task.id, title: task.note_title, payload }], "soon");
    return json({ success: true, pending_sync: true });
  }
  if (blanksId) {
    const id = decodeURIComponent(blanksId);
    const question = questionsOf(view).get(id);
    if (!question) return undefined;
    const user_blanks = body.user_blanks as string[];
    const op: Op = { kind: "accept_blanks", at, question_id: id, user_blanks };
    const mastery = masteryOf({ ...view, ops: [...view.ops, op] })[id];
    await offline.append([op], "idle");
    const { question: updated, added } = addBlanks(question, user_blanks);
    return json({ ok: true, question: updated, added_aliases: added, mastery });
  }

  switch (route) {
    case "GET /notes":
      return json(notesOf(view));
    case "GET /tasks":
      // Only the list the app shows; other filters go to the computer.
      return query.toString() === "hideArchived=1" ? json(tasksOf(view)) : undefined;
    case "GET /stats":
      return query.has("tags") ? undefined : json(view.state.stats);
    case "GET /daily-mode":
      return json(view.state.daily_mode);
    case "GET /tags":
      return json(view.state.tags);
    case "GET /questions/mastery": {
      const noteId = query.get("note_id");
      const all = Object.entries(masteryOf(view));
      return json({ mastery: Object.fromEntries(noteId ? all.filter(([, m]) => m.note_id === Number(noteId)) : all) });
    }
    case "GET /questions/unlinked": {
      const mastery = masteryOf(view);
      const questions = unlinked(questionsOf(view).values()).map((q) => ({
        ...q,
        mastery_score: mastery[q.id ?? ""]?.mastery_score,
      }));
      return json({ count: questions.length, questions });
    }
    case "POST /quiz/load": {
      const note = view.state.notes.find((n) => n.id === body.note_id);
      if (!note || body.source_dir || body.inline_questions) return undefined;
      const all = questionsOf(view);
      const questions = (note.question_ids ?? []).map((id) => all.get(id)).filter((q) => q !== undefined);
      if (!questions.length && body.generate_if_empty) return undefined;
      return json({ questions, sources_used: questions.length ? ["bank"] : [] });
    }
    case "POST /quiz/pool":
      return json(poolOf(view, body));
    case "POST /questions/attempt":
    case "POST /questions/attempts/batch": {
      const single = route.endsWith("/attempt");
      const payloads = (single ? [body] : body.items) as AttemptPayload[];
      const ops = payloads.map((payload): Op => ({ kind: "attempt", at, payload }));
      const mastery = masteryOf({ ...view, ops: [...view.ops, ...ops] });
      await offline.append(ops, "idle");
      if (single) return json({ ok: true, question_id: payloads[0].question_id, ...mastery[payloads[0].question_id] });
      const updated = Object.fromEntries(payloads.map((p) => [p.question_id, mastery[p.question_id]]));
      return json({ ok: true, recorded: ops.length, mastery: updated });
    }
    case "POST /tasks/practice-log":
      await offline.append([{ kind: "practice_log", at, payload: body }], "soon");
      return json({ success: true, pending_sync: true }, 201);
  }
  return undefined;
}

/** Actions a phone could have stored if offline use were on: say plainly that this one is lost. */
const RECORDS_WORK = /^\/api\/(?:questions\/attempt(?:s\/batch)?|questions\/[^/]+\/blanks\/accept|tasks\/\d+\/complete|tasks\/practice-log)$/;
/** Requests that change nothing the snapshot holds. */
const NO_STUDY_DATA =
  /^\/api\/(?:llm|auth|help|vault|fs|quick-notes|resources|coach\/(?!.*apply))|\/(?:prompt|draw|explain|preview|parse|grade-essay)$|-prompt$/;

function unreachable(path: string, timedOut: boolean): Response {
  let detail: string;
  if (isLocalPage()) {
    detail = zh() ? "連不到 Mentorion 後端，請確認它有開著。" : "Cannot reach the Mentorion backend. Is it running?";
  } else if (offline.enabled) {
    detail = zh() ? "連不到電腦，這個功能要連著電腦才能用。" : "Computer unreachable. This needs the computer.";
  } else {
    detail = zh()
      ? "連不到電腦：可能睡著了、程式沒開，或 Tailscale 沒連上。"
      : "Computer unreachable: it may be asleep, the app not running, or Tailscale disconnected.";
  }
  if (RECORDS_WORK.test(path) && !offline.enabled) {
    if (zh()) {
      detail += timedOut ? "這次的紀錄可能沒有存下來。" : "這次的紀錄沒有存下來。";
      if (!isLocalPage()) detail += "想在電腦關著時也能用，請先到設定打開「離線使用」。";
    } else {
      detail += timedOut ? " This may not have been saved." : " This was not saved.";
      if (!isLocalPage()) detail += " To work while the computer is off, turn on Offline use in Settings.";
    }
  }
  return json({ detail, code: "needs_computer" }, 503);
}

async function fromComputer(input: RequestInfo | URL, init: RequestInit, method: string, path: string) {
  const changesData = method !== "GET" && !NO_STUDY_DATA.test(path);
  if (offline.enabled) {
    if (!(await offline.reachable())) return unreachable(path, false);
    // Work done earlier on this device comes first, or the change would be applied out of order.
    if (changesData && !(await offline.flush())) {
      if (offline.getStatus().problem === "unreachable") return unreachable(path, false);
      const detail = zh() ? "還有紀錄沒同步，請先到設定的「離線使用」處理。" : "Unsynced work first: see Offline use in Settings.";
      return json({ detail, code: "unsynced" }, 409);
    }
  }
  // AI requests may take minutes; only quick ones get a limit.
  const limit = !isLocalPage() && (method === "GET" || RECORDS_WORK.test(path)) ? READ_MS : undefined;
  const started = Date.now();
  const res = await reach(input, init, limit);
  if (!res) {
    if (offline.enabled) offline.reportUnreachable();
    return unreachable(path, limit !== undefined && Date.now() - started >= limit);
  }
  if (offline.enabled && changesData && res.ok) offline.markStale();
  return res;
}

function parseBody(body: BodyInit | null | undefined): Record<string, unknown> {
  try {
    return typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function startOffline() {
  window.fetch = async (input, init = {}) => {
    if (input instanceof Request) return nativeFetch(input, init);
    const url = new URL(input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return nativeFetch(input, init);
    const method = (init.method ?? "GET").toUpperCase();
    // Pictures come from the service worker's cache.
    if (method === "GET" && /^\/api\/library\/notes\/\d+\/files\//.test(url.pathname)) return nativeFetch(input, init);
    if (offline.enabled) {
      try {
        const local = await answer(method, url, parseBody(init.body));
        if (local) return local;
      } catch (err) {
        console.error("Offline storage failed:", err);
        const detail = zh() ? "無法讀寫這台裝置的離線資料，這次沒有存下來。" : "This device's offline storage failed. Not saved.";
        return json({ detail, code: "offline_storage" }, 507);
      }
    }
    return fromComputer(input, init, method, url.pathname);
  };
  offline.onSynced = (reply) => {
    const conflicts = reply.skipped.filter((s) => s.reason === "quick_note_conflict").length;
    const detail: SyncedDetail = { skipped: reply.skipped.length - conflicts, conflicts };
    window.dispatchEvent(new CustomEvent(SYNCED_EVENT, { detail }));
  };
  offline.start();
}
