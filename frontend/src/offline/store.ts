/**
 * Offline storage and send queue (docs/specs/phone-access-spec.md §3-§7). Generic: it stores a snapshot and a list of
 * operations and decides when to sync; what they mean is up to the app that configures it (mentorion.ts).
 */

export type OfflineProblem = "unreachable" | "rejected" | "version";

/** How far a sync has really come. Set only after the computer answered, so an unreachable one never looks stuck. */
export interface SyncProgress {
  stage: "send" | "download" | "save" | "done";
  /** Operations in this batch; 0 when it only checks for updates. */
  sending: number;
  /** Attachments being saved, when there are new ones. */
  pictures?: { saved: number; total: number };
  /** Takes long enough to be worth a line of its own; quick syncs would only flash. */
  slow: boolean;
}

export interface OfflineStatus {
  enabled: boolean;
  syncing: boolean;
  progress?: SyncProgress;
  pending: number;
  syncedAt?: string;
  problem?: OfflineProblem;
  /** Why the computer refused the batch. */
  message?: string;
  /** The browser promised not to clear this data by itself. */
  persisted?: boolean;
}

export interface Attachment {
  url: string;
  version: string;
}

export interface SyncReply<Library, State> {
  library_hash: string;
  library: Library | null;
  state: State;
}

export interface OfflineConfig<Library, State, Op, Reply extends SyncReply<Library, State>> {
  /** Names the database, caches, lock and settings of this app. */
  name: string;
  version: number;
  /** The computer's version; `undefined` when it cannot be reached. Never throws. */
  hello: () => Promise<{ version?: number } | undefined>;
  /**
   * Sends one batch and returns the answer; `undefined` when it cannot be reached. Never throws. `onAnswer` is called
   * when the computer has handled the batch and the download begins.
   */
  push: (
    body: {
      version: number;
      library_hash?: string;
      batch?: { id: string; ops: Op[] };
    },
    onAnswer: () => void,
  ) => Promise<{ status: number; body: Reply & { detail?: string } } | undefined>;
  attachments: (library: Library) => Attachment[];
  fetchAttachment: (url: string) => Promise<Response>;
}

type StoredLibrary<L> = { hash: string; format: number; data: L };
type StoredState<S> = { data: S; syncedAt: string };
type StoredOp<Op> = { seq: number; op: Op };
type Batch = { id: string; last: number };

/** Answering several questions in a row counts as one pause-free session; send when it stops. */
const IDLE_MS = 8_000;
const SOON_MS = 300;
const RETRY_MS = 60_000;
const BATCH_SIZE = 500;
/** How long a contact (or a failed one) is trusted before asking again. */
const CONTACT_MS = 15_000;
const FAILED_MS = 5_000;
/** A sync longer than this shows its stages; "done" then stays for DONE_MS. */
const SLOW_MS = 1_500;
const DONE_MS = 1_500;

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB"));
  });
const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB"));
  });

/** Needs HTTPS (or localhost) and the built app; the dev server has no service worker. */
export const offlineSupported = () =>
  import.meta.env.PROD &&
  window.isSecureContext &&
  "serviceWorker" in navigator &&
  "indexedDB" in window &&
  "locks" in navigator;

export class OfflineStore<Library, State, Op, Reply extends SyncReply<Library, State>> {
  private readonly config: OfflineConfig<Library, State, Op, Reply>;
  private status: OfflineStatus;
  private listeners = new Set<() => void>();
  private opening?: Promise<IDBDatabase>;
  private library?: StoredLibrary<Library>;
  private state?: StoredState<State>;
  private ops: StoredOp<Op>[] = [];
  private running?: Promise<boolean>;
  private timer?: number;
  private progressTimer?: number;
  private stale = false;
  private lastContact = 0;
  private lastFailure = 0;
  /** Called after every completed sync. */
  onSynced?: (reply: Reply) => void;

  constructor(config: OfflineConfig<Library, State, Op, Reply>) {
    this.config = config;
    let enabled = false;
    try {
      enabled = offlineSupported() && localStorage.getItem(this.flag) === "1";
    } catch {
      // No localStorage: treat as turned off.
    }
    this.status = { enabled, syncing: false, pending: 0 };
  }

  private get flag() {
    return `${this.config.name}.offline`;
  }
  private get attachmentCache() {
    return `${this.config.name}-attachments`;
  }
  get enabled() {
    return this.status.enabled;
  }
  getStatus = () => this.status;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<OfflineStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l();
  }

  /** Syncs now, and whenever the app comes back to the front or the network returns. */
  start() {
    const sync = () => {
      if (this.enabled && document.visibilityState === "visible") void this.sync();
    };
    document.addEventListener("visibilitychange", sync);
    // Turned on or off in another tab.
    window.addEventListener("storage", (e) => {
      if (e.key === this.flag) location.reload();
    });
    window.addEventListener("online", sync);
    // A computer that wakes up sends no signal.
    window.setInterval(() => {
      if (this.status.problem === "unreachable") sync();
    }, RETRY_MS);
    sync();
  }

  // --- Storage -------------------------------------------------------------------------------------------------

  private open(): Promise<IDBDatabase> {
    this.opening ??= (async () => {
      const req = indexedDB.open(`${this.config.name}-offline`, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("kv");
        req.result.createObjectStore("ops", { autoIncrement: true });
      };
      const db = await result(req);
      // Another tab is removing the data: step aside.
      db.onversionchange = () => db.close();
      await this.read(db);
      return db;
    })();
    this.opening.catch(() => (this.opening = undefined));
    return this.opening;
  }

  private async read(db: IDBDatabase) {
    const tx = db.transaction(["kv", "ops"]);
    const [kv, store] = [tx.objectStore("kv"), tx.objectStore("ops")];
    const [library, state, seqs, ops, persisted] = await Promise.all([
      result(kv.get("library") as IDBRequest<StoredLibrary<Library> | undefined>),
      result(kv.get("state") as IDBRequest<StoredState<State> | undefined>),
      result(store.getAllKeys()),
      result(store.getAll() as IDBRequest<Op[]>),
      navigator.storage?.persisted?.().catch(() => false),
    ]);
    // A snapshot from another version may lack fields: wait for the next sync. Unsent operations are always kept.
    this.library = library?.format === this.config.version ? library : undefined;
    this.state = this.library && state;
    this.ops = ops.map((op, i) => ({ seq: Number(seqs[i]), op }));
    this.set({ pending: this.ops.length, syncedAt: state?.syncedAt, persisted });
  }

  /** The stored snapshot and the operations not sent yet; `undefined` before the first download. */
  async view(fresh = true): Promise<{ library: Library; state: State; ops: Op[] } | undefined> {
    if (fresh && this.stale) {
      this.stale = false;
      await this.running;
      await this.sync();
    }
    await this.open();
    if (!this.library || !this.state) return undefined;
    return { library: this.library.data, state: this.state.data, ops: this.ops.map((o) => o.op) };
  }

  /** Something was changed directly on the computer: download again before the next read. */
  markStale() {
    this.stale = true;
  }

  /** Stores operations; resolves only once they are safely on the device. */
  async append(ops: Op[], when: "idle" | "soon") {
    const db = await this.open();
    const tx = db.transaction("ops", "readwrite");
    const store = tx.objectStore("ops");
    const seqs = ops.map((op) => result(store.add(op)));
    await done(tx);
    for (const [i, req] of seqs.entries()) {
      const seq = Number(await req);
      // A sync that read the store meanwhile already has it.
      if (!this.ops.some((o) => o.seq === seq)) this.ops.push({ seq, op: ops[i] });
    }
    this.set({ pending: this.ops.length });
    this.later(when === "soon" ? SOON_MS : IDLE_MS);
  }

  // --- Progress ------------------------------------------------------------------------------------------------

  private begin(sending: number) {
    clearTimeout(this.progressTimer);
    this.set({ progress: { stage: "send", sending, slow: false } });
    this.progressTimer = window.setTimeout(() => this.advance({ slow: true }), SLOW_MS);
  }

  private advance(patch: Partial<SyncProgress>) {
    const { progress } = this.status;
    if (progress) this.set({ progress: { ...progress, ...patch } });
  }

  /** "Done" is shown only after stages were; a failure is told by `problem`. */
  private finish(ok: boolean) {
    clearTimeout(this.progressTimer);
    if (ok && this.status.progress?.slow && !this.ops.length) {
      this.advance({ stage: "done", pictures: undefined });
      this.progressTimer = window.setTimeout(() => this.set({ progress: undefined }), DONE_MS);
    } else if (this.status.progress) {
      this.set({ progress: undefined });
    }
  }

  // --- Sync ----------------------------------------------------------------------------------------------------

  private later(ms: number) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.sync(), ms);
  }

  private failed(): false {
    this.lastFailure = Date.now();
    this.lastContact = 0;
    this.set({ problem: "unreachable" });
    return false;
  }

  /** A request outside the store failed to reach the computer. */
  reportUnreachable() {
    this.failed();
  }

  /** Whether the computer answers; a recent answer is reused, so a sleeping computer costs one wait, not many. */
  async reachable(): Promise<boolean> {
    if (Date.now() - this.lastContact < CONTACT_MS) return true;
    if (Date.now() - this.lastFailure < FAILED_MS) return false;
    if (!(await this.config.hello())) return this.failed();
    this.lastContact = Date.now();
    if (this.status.problem === "unreachable") this.set({ problem: undefined });
    return true;
  }

  /** Sends what is pending and downloads a new snapshot. False when it could not; never throws. */
  sync = (): Promise<boolean> => {
    this.running ??= navigator.locks
      .request(`${this.config.name}-sync`, () => this.run())
      .catch((err: unknown) => {
        this.set({ problem: "rejected", message: err instanceof Error ? err.message : String(err) });
        return false;
      })
      .then((ok) => {
        this.finish(ok);
        return ok;
      })
      .finally(() => {
        this.running = undefined;
        this.set({ syncing: false });
      });
    return this.running;
  };

  /** Everything sent; needed before changing something directly on the computer. */
  async flush(): Promise<boolean> {
    for (let i = 0; i < 3 && this.ops.length; i++) if (!(await this.sync())) return false;
    return !this.ops.length;
  }

  private async run(): Promise<boolean> {
    clearTimeout(this.timer);
    this.set({ syncing: true });
    const db = await this.open();
    const hello = await this.config.hello();
    if (!hello) return this.failed();
    this.lastContact = Date.now();
    void navigator.serviceWorker
      .getRegistration()
      .then((r) => r?.update())
      .catch(() => undefined);
    if (hello.version !== this.config.version) {
      this.set({ problem: "version" });
      return false;
    }
    // Another tab may have added operations or just finished syncing: what is stored counts.
    await this.read(db);
    let batch = await result(db.transaction("kv").objectStore("kv").get("batch") as IDBRequest<Batch | undefined>);
    if (!batch && this.ops.length) {
      // Fixed before sending, so a resend after a lost reply is exactly the same batch.
      batch = { id: crypto.randomUUID(), last: this.ops[Math.min(BATCH_SIZE, this.ops.length) - 1].seq };
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(batch, "batch");
      await done(tx);
    }
    const last = batch?.last ?? 0;
    const ops = this.ops.filter((o) => o.seq <= last).map((o) => o.op);
    if (this.status.problem === "unreachable") this.set({ problem: undefined });
    this.begin(ops.length);
    const answer = await this.config.push(
      { version: this.config.version, library_hash: this.library?.hash, batch: batch && { id: batch.id, ops } },
      () => this.advance({ stage: "download" }),
    );
    if (!answer) return this.failed();
    if (answer.status !== 200) {
      this.set(
        answer.status === 409
          ? { problem: "version" }
          : { problem: "rejected", message: answer.body.detail ?? `HTTP ${answer.status}` },
      );
      return false;
    }
    const reply = answer.body;
    this.advance({ stage: "save" });
    // The new snapshot and "this batch is done" are one transaction: closed halfway, neither counts.
    const tx = db.transaction(["kv", "ops"], "readwrite");
    const kv = tx.objectStore("kv");
    if (reply.library) {
      const stored: StoredLibrary<Library> = {
        hash: reply.library_hash,
        format: this.config.version,
        data: reply.library,
      };
      kv.put(stored, "library");
    }
    const state: StoredState<State> = { data: reply.state, syncedAt: new Date().toISOString() };
    kv.put(state, "state");
    if (batch) {
      kv.delete("batch");
      tx.objectStore("ops").delete(IDBKeyRange.upperBound(batch.last));
    }
    await done(tx);
    await this.read(db);
    await this.keepAttachments(db);
    this.lastContact = Date.now();
    this.set({ problem: undefined, message: undefined });
    this.onSynced?.(reply);
    if (this.ops.length) this.later(SOON_MS);
    return true;
  }

  /** Downloads new or changed attachments and drops unused ones. A failed one is tried again next time. */
  private async keepAttachments(db: IDBDatabase) {
    if (!this.library) return;
    const wanted = new Map(this.config.attachments(this.library.data).map((a) => [a.url, a.version]));
    const have =
      (await result(
        db.transaction("kv").objectStore("kv").get("attachments") as IDBRequest<Record<string, string> | undefined>,
      )) ?? {};
    if (!wanted.size && !Object.keys(have).length) return;
    const cache = await caches.open(this.attachmentCache);
    let changed = false;
    for (const url of Object.keys(have)) {
      if (wanted.has(url)) continue;
      await cache.delete(url);
      delete have[url];
      changed = true;
    }
    const missing = [...wanted].filter(([url, version]) => have[url] !== version);
    for (const [i, [url, version]] of missing.entries()) {
      this.advance({ pictures: { saved: i, total: missing.length } });
      const res = await this.config.fetchAttachment(url).catch(() => undefined);
      // Unreachable or too many requests: the rest would fail too.
      if (!res || res.status === 429) break;
      if (!res.ok) continue;
      await cache.put(url, res);
      have[url] = version;
      changed = true;
    }
    if (!changed) return;
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(have, "attachments");
    await done(tx);
  }

  // --- Turning on and off --------------------------------------------------------------------------------------

  /** Counts as on only once both the app and the snapshot are stored; otherwise returns what went wrong. */
  async enable(): Promise<{ problem?: OfflineProblem; message?: string } | undefined> {
    try {
      await navigator.serviceWorker.register("/sw.js");
      const ready = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<undefined>((r) => setTimeout(r, 60_000)),
      ]);
      if (!ready || !(await this.sync())) throw new Error("offline setup failed");
      localStorage.setItem(this.flag, "1");
    } catch (err) {
      const { problem, message = err instanceof Error ? err.message : String(err) } = this.status;
      if (!this.ops.length) await this.erase();
      this.set({ problem: undefined, message: undefined });
      return { problem, message };
    }
    const persisted = await navigator.storage?.persist?.().catch(() => false);
    this.set({ enabled: true, persisted });
    return undefined;
  }

  /** Removes everything from this device. The caller makes sure nothing unsent is lost. */
  async disable(): Promise<void> {
    clearTimeout(this.timer);
    await this.running;
    clearTimeout(this.progressTimer);
    localStorage.removeItem(this.flag);
    await this.erase();
    this.status = { enabled: false, syncing: false, pending: 0 };
    this.set({});
  }

  private async erase() {
    const db = await this.opening?.catch(() => undefined);
    db?.close();
    this.opening = this.library = this.state = undefined;
    this.ops = [];
    await result(indexedDB.deleteDatabase(`${this.config.name}-offline`));
    await (await navigator.serviceWorker.getRegistration())?.unregister();
    for (const key of await caches.keys()) if (key.startsWith(`${this.config.name}-`)) await caches.delete(key);
  }

  /** Switches to the computer's current version of the app and reloads. */
  async update(): Promise<void> {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update().catch(() => undefined);
    const worker = registration?.installing ?? registration?.waiting;
    if (worker) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 30_000);
        const step = () => {
          if (worker.state === "installed") worker.postMessage("activate");
          if (worker.state !== "activated" && worker.state !== "redundant") return;
          clearTimeout(timer);
          resolve();
        };
        worker.addEventListener("statechange", step);
        step();
      });
    }
    location.reload();
  }

  /** Unsent operations as a file; `batch` has the format of the sync request. */
  pendingFile() {
    return {
      format: `${this.config.name}-offline`,
      version: this.config.version,
      exportedAt: new Date().toISOString(),
      batch: { id: crypto.randomUUID(), ops: this.ops.map((o) => o.op) },
    };
  }
}
