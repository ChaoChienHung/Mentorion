import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  BarChart3,
  BookOpen,
  Calendar as CalendarIcon,
  ChevronLeft,
  Database,
  FolderSync,
  Info,
  ListChecks,
  Loader2,
  Lock,
  NotebookPen,
  PlusCircle,
  Settings,
  Shuffle,
  Sparkles,
  X,
} from "lucide-react";
import { useAuth } from "./context/AuthContext";
import { useActionNotify } from "./hooks/useActionNotify";
import { useBackLayer } from "./hooks/useBackLayer";
import { usePhone } from "./hooks/usePhone";
import { ModalShell } from "./components/ModalShell";
import {
  DailyModeBanner,
  DailyModeSettingsModal,
  DailyModeSidebarCard,
} from "./components/DailyModePanel";
import { MobileNav } from "./components/MobileNav";
import { PhoneMorePage } from "./components/PhoneMorePage";
import { OfflineStatusBar } from "./components/OfflineStatusBar";
import { TodayView } from "./components/TodayView";
import { QuickNotesButton } from "./components/QuickNotesButton";
import { MENTORION_COPY, type MentorionLang } from "./i18n";
import { setTagCatalog, tagText, useTagCatalog, type TagCatalog } from "./utils/tags";
import type {
  DailyModeSettings,
  DailyModeStatus,
  Note,
  QuestionBankInitialFilter,
  StatsResponse,
  Task,
} from "./types";
import { SYNCED_EVENT } from "./offline/mentorion";
import { useOffline } from "./offline/useOffline";
import { QUICK_NOTES_EVENT } from "./utils/quickNotes";
import { readApiError } from "./utils/apiError";
import { copyToClipboard } from "./utils/clipboard";
import { toLocalDateStr } from "./utils/date";
import { REVIEW_GRADES, reviewGradeHint, reviewGradeLabel, type ReviewGrade } from "./utils/reviewGrades";
import { resetWorkspaceScroll, WORKSPACE_SCROLL_CONTAINER_ID } from "./utils/scroll";

const loadReader = () => import("./components/EditorialReaderView");
const loadBank = () => import("./components/QuestionBankView");
const loadPractice = () => import("./components/InterleavedPracticeView");
const loadRevisionCard = () => import("./components/RevisionCardModal");
const loadCalendar = () => import("./components/CalendarScheduleView");
const loadQuickNotes = () => import("./components/QuickNotes");
const loadSettings = () => import("./components/SettingsModal");
/** Fetched once the first page is up, so the first tap on a tab does not wait. */
const LIKELY_NEXT = [loadRevisionCard, loadReader, loadPractice, loadBank, loadCalendar, loadQuickNotes, loadSettings];

const OverviewView = lazy(() =>
  import("./components/OverviewView").then((m) => ({ default: m.OverviewView })),
);
const HelpModal = lazy(() => import("./components/HelpModal").then((m) => ({ default: m.HelpModal })));
const QuickNotes = lazy(() => loadQuickNotes().then((m) => ({ default: m.QuickNotes })));
const SettingsModal = lazy(() => loadSettings().then((m) => ({ default: m.SettingsModal })));
const CalendarScheduleView = lazy(() =>
  loadCalendar().then((m) => ({ default: m.CalendarScheduleView })),
);
const NewTaskView = lazy(() =>
  import("./components/NewTaskView").then((m) => ({ default: m.NewTaskView })),
);
const StatsView = lazy(() =>
  import("./components/StatsView").then((m) => ({ default: m.StatsView })),
);
const EditorialReaderView = lazy(() =>
  loadReader().then((m) => ({ default: m.EditorialReaderView })),
);
const QuestionBankView = lazy(() =>
  loadBank().then((m) => ({ default: m.QuestionBankView })),
);
const InterleavedPracticeView = lazy(() =>
  loadPractice().then((m) => ({ default: m.InterleavedPracticeView })),
);
const SchemaSourcePanel = lazy(() =>
  import("./components/SchemaSourcePanel").then((m) => ({ default: m.SchemaSourcePanel })),
);
const CoachPanel = lazy(() =>
  import("./components/CoachPanel").then((m) => ({ default: m.CoachPanel })),
);
const RevisionCardModal = lazy(() =>
  loadRevisionCard().then((m) => ({ default: m.RevisionCardModal })),
);

interface GoogleProfile {
  photoURL: string | null;
  displayName: string | null;
  email: string | null;
}

function ViewLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-20 text-zinc-400">
      <Loader2 size={20} className="animate-spin" />
    </div>
  );
}

export default function App() {
  const phone = usePhone();
  const { token } = useAuth();

  // Custom fetch wrapper injecting Bearer token if present (local single-user mode by default)
  const authFetch = useCallback(
    async (url: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers);
      if (token && !headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${token}`);
      }
      return fetch(url, { ...options, headers });
    },
    [token],
  );

  // Sidebar tab state & language setting
  const [activeTab, setActiveTab] = useState<
    "cover" | "reading" | "bank" | "calendar" | "interleaved" | "add_task" | "stats" | "schema" | "coach" | "sync"
  >("cover");

  useLayoutEffect(() => {
    resetWorkspaceScroll();
  }, [activeTab]);

  // Other views can open the Question Bank pre-filtered; the key remounts it with that filter.
  const [bankInitialFilter, setBankInitialFilter] = useState<QuestionBankInitialFilter | null>(null);
  const [bankFilterKey, setBankFilterKey] = useState(0);
  const openQuestionBank = useCallback((filter: QuestionBankInitialFilter) => {
    setBankInitialFilter(filter);
    setBankFilterKey((k) => k + 1);
    setActiveTab("bank");
  }, []);
  const [lang, setLang] = useState<MentorionLang>(() =>
    localStorage.getItem("mentorion-lang") === "en" ? "en" : "zh-Hant",
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [quickNotesOpen, setQuickNotesOpen] = useState(false);
  // Stays mounted after the first use, so unsaved drafts survive closing it.
  const [quickNotesUsed, setQuickNotesUsed] = useState(false);
  if (quickNotesOpen && !quickNotesUsed) setQuickNotesUsed(true);
  // Below md the sidebar is replaced by the bottom tabs and the "More" page.
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Cmd+. / Ctrl+. opens and closes quick notes from any view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ".") {
        e.preventDefault();
        setQuickNotesOpen((open) => !open);
      }
    };
    const onAsked = () => setQuickNotesOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(QUICK_NOTES_EVENT, onAsked);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(QUICK_NOTES_EVENT, onAsked);
    };
  }, []);
  const [llmAvailable, setLlmAvailable] = useState<boolean>(false);
  const t = MENTORION_COPY[lang];

  const refreshLlmStatus = useCallback(() => {
    fetch("/api/llm/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setLlmAvailable(Boolean(data.available));
      })
      .catch(() => {
        setLlmAvailable(false);
      });
  }, []);

  useEffect(() => {
    refreshLlmStatus();
  }, [refreshLlmStatus]);

  const handleChangeLang = (next: MentorionLang) => {
    setLang(next);
    localStorage.setItem("mentorion-lang", next);
  };

  // Google API credential
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [googleUser, setGoogleUser] = useState<GoogleProfile | null>(null);
  const [isSyncingGcal, setIsSyncingGcal] = useState(false);
  const [syncStatusMsg, setSyncStatusMsg] = useState("");

  // Data State
  const [notes, setNotes] = useState<Note[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [dailyMode, setDailyMode] = useState<DailyModeStatus | null>(null);
  const [dailyModeOpen, setDailyModeOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notesLoading, setNotesLoading] = useState(true);

  // Calendar view parameters
  const [currentCalendarDate, setCurrentCalendarDate] = useState<Date>(new Date());
  const [hideCompleted, setHideCompleted] = useState<boolean>(() => {
    try {
      return localStorage.getItem("mentorion.calendar.hideCompleted") === "1";
    } catch {
      return false;
    }
  });
  const toggleHideCompleted = () => {
    setHideCompleted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("mentorion.calendar.hideCompleted", next ? "1" : "0");
      } catch {
        /* storage unavailable: keep in-memory only */
      }
      return next;
    });
  };
  const [selectedDateStr, setSelectedDateStr] = useState<string>(toLocalDateStr());

  // Modals / Detail Card Popups state
  const [activeRevisionCardTask, setActiveRevisionCardTask] = useState<Task | null>(null);
  const [revisionCardInitialMode, setRevisionCardInitialMode] = useState<"note" | "setup">("note");
  const [completingTask, setCompletingTask] = useState<Task | null>(null);
  const [completingRating, setCompletingRating] = useState<ReviewGrade>(3);
  const [anchorOption, setAnchorOption] = useState<"A" | "B">("B");
  const { notifySuccess, notifyError, notifyInfo } = useActionNotify();
  const offlineStatus = useOffline();
  useTagCatalog(); // re-render tag labels everywhere once the list is loaded
  const [selectedStatsTags, setSelectedStatsTags] = useState<string[]>([]);
  const [filteredStats, setFilteredStats] = useState<StatsResponse | null>(null);
  const [showTagBreakdown, setShowTagBreakdown] = useState(false);

  // Pre-filled scheduling params passed into NewTaskView (e.g. from DailyModeBanner backlog chips)
  const [newTaskType, setNewTaskType] = useState<"new" | "practice">("new");
  const [newTaskFirstDate, setNewTaskFirstDate] = useState(toLocalDateStr());

  // Fetch study & schedule data
  // Until then an empty list does not mean "nothing due".
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const fetchData = useCallback(async () => {
    // Every note with its full text: by far the largest answer. A phone starts on a page that does without it, so there
    // it is asked for last and does not compete with the rest.
    const loadNotes = () =>
      authFetch("/api/notes")
        .then((r) => (r.ok ? r.json() : null))
        .then((list) => {
          if (Array.isArray(list)) setNotes(list);
        })
        .catch((err) => console.error("Error fetching notes:", err))
        .finally(() => setNotesLoading(false));
    const early = window.matchMedia("(max-width: 767px)").matches ? undefined : loadNotes();
    try {
      const [tasksRes, statsRes, dailyModeRes, tagsRes] = await Promise.all([
        authFetch("/api/tasks?hideArchived=1").then((r) => (r.ok ? r.json() : null)),
        authFetch("/api/stats").then((r) => (r.ok ? r.json() : null)),
        authFetch("/api/daily-mode").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        authFetch("/api/tags").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);

      if (tagsRes) setTagCatalog(tagsRes as TagCatalog);
      if (Array.isArray(tasksRes)) {
        setTasks(tasksRes);
        setTasksLoaded(true);
      }
      if (statsRes && !statsRes.error) setStats(statsRes);
      if (dailyModeRes && dailyModeRes.phase) setDailyMode(dailyModeRes as DailyModeStatus);
    } catch (err) {
      console.error("Error fetching data:", err);
    } finally {
      setLoading(false);
    }
    await (early ?? loadNotes());
  }, [authFetch]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // Today and the calendar show tasks only.
  const waiting = loading || (notesLoading && !(phone && (activeTab === "cover" || activeTab === "calendar")));
  useEffect(() => {
    if (waiting) return;
    const timer = window.setTimeout(() => {
      // Offline or a new version on the computer: the view itself tries again when it is opened.
      for (const load of LIKELY_NEXT) load().catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  // What the computer worked out from this device's records: next dates, new tasks, statistics.
  useEffect(() => {
    const onSynced = (e: Event) => {
      void fetchData();
      const skipped = (e as CustomEvent<number>).detail;
      if (skipped > 0) {
        notifyInfo(
          lang === "zh-Hant"
            ? `已同步；${skipped} 筆在電腦上已完成或刪除，沒有重複計入`
            : `Synced; ${skipped} already done or deleted on the computer and not counted twice`,
        );
      }
    };
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(SYNCED_EVENT, onSynced);
  }, [fetchData, notifyInfo, lang]);

  const notifyFailure = async (res: Response) => {
    const { message } = readApiError(await res.json().catch(() => null), `HTTP ${res.status}`);
    notifyError(message);
  };

  const saveDailyMode = async (settings: DailyModeSettings): Promise<string | null> => {
    try {
      const res = await authFetch("/api/daily-mode", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return typeof err.detail === "string" ? err.detail : "";
      }
      setDailyMode((await res.json()) as DailyModeStatus);
      return null;
    } catch {
      return "";
    }
  };

  const scheduleNewTaskOn = (isoDate: string) => {
    setNewTaskType("new");
    setNewTaskFirstDate(isoDate);
    setActiveTab("add_task");
  };

  useEffect(() => {
    if (selectedStatsTags.length === 0) {
      setFilteredStats(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams();
    for (const tag of selectedStatsTags) {
      params.append("tags", tag);
    }
    authFetch(`/api/stats?${params.toString()}`)
      .then(async (res) => {
        if (res.ok) return res.json();
        // Without an answer the totals of every tag would show under the chosen ones.
        if (!cancelled) {
          setSelectedStatsTags([]);
          notifyError(readApiError(await res.json().catch(() => null), `HTTP ${res.status}`).message);
        }
        return null;
      })
      .then((data) => {
        if (!cancelled && data && !data.error) {
          setFilteredStats(data as StatsResponse);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedStatsTags, stats, authFetch, notifyError]);

  // --- Google Calendar OAuth & Sync (Firebase loaded lazily on user action) ---
  const handleConnectGoogle = async () => {
    try {
      setSyncStatusMsg("正在開啟 Google 授權視窗...");
      const [
        { initializeApp, getApps },
        { getAuth, signInWithPopup, GoogleAuthProvider },
        { default: firebaseConfig },
      ] = await Promise.all([
        import("firebase/app"),
        import("firebase/auth"),
        import("../firebase-applet-config.json"),
      ]);
      const firebaseApp = getApps()[0] ?? initializeApp(firebaseConfig);
      const firebaseAuth = getAuth(firebaseApp);
      const provider = new GoogleAuthProvider();
      provider.addScope("https://www.googleapis.com/auth/calendar");
      provider.addScope("https://www.googleapis.com/auth/calendar.events");

      const result = await signInWithPopup(firebaseAuth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const oauthToken = credential?.accessToken;

      if (oauthToken) {
        setGoogleAccessToken(oauthToken);
        setGoogleUser({
          photoURL: result.user.photoURL,
          displayName: result.user.displayName,
          email: result.user.email,
        });
        setSyncStatusMsg("Google 帳戶已成功連接，隨時可以同步月曆！");
        setActiveTab("sync");
      } else {
        setSyncStatusMsg("未能成功取得 Google 授權憑證。");
      }
    } catch (error: unknown) {
      console.error("Google Auth Error:", error);
      const message = error instanceof Error ? error.message : String(error);
      setSyncStatusMsg(`授權失敗: ${message}`);
    }
  };

  // From Settings: the console shows the connection progress and any error.
  const openCalendarSync = () => {
    setSettingsOpen(false);
    setActiveTab("sync");
    if (!googleAccessToken) void handleConnectGoogle();
  };

  // Export current schedule tasks directly to Google Calendar
  const handleExportToGcal = async () => {
    if (!googleAccessToken) {
      notifyError(
        lang === "zh-Hant"
          ? "請先連接您的 Google 帳戶。"
          : "Please connect your Google account first.",
      );
      return;
    }

    setIsSyncingGcal(true);
    setSyncStatusMsg("正在將您的學習與複習任務同步至 Google Calendar...");

    try {
      let successCount = 0;
      const pendingTasks = tasks.filter((tk) => !tk.is_completed);

      for (const tk of pendingTasks) {
        const eventBody = {
          summary: `[複習] ${tk.note_title}`,
          description: `Mentorion 間隔記憶複習\n標籤：${tagText(tk.note_tags, lang, "無")}\n學習類型：${tk.note_type}\n複習模式：${tk.note_pattern}\n熟練度：${tk.mastery_level ?? 0}/6\n這是第 ${tk.revision_number} 次複習任務。`,
          start: tk.time_start
            ? { dateTime: `${tk.scheduled_date}T${tk.time_start}:00`, timeZone: "Asia/Taipei" }
            : { date: tk.scheduled_date },
          end: tk.time_end
            ? { dateTime: `${tk.scheduled_date}T${tk.time_end}:00`, timeZone: "Asia/Taipei" }
            : { date: tk.scheduled_date },
        };

        const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${googleAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(eventBody),
        });

        if (res.ok) {
          const gcalEvent = await res.json();
          await authFetch(`/api/tasks/${tk.id}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ gcalEventId: gcalEvent.id }),
          });
          successCount++;
        }
      }

      setSyncStatusMsg(`同步完成！已成功將 ${successCount} 個待辦複習任務匯出至 Google Calendar。`);
      await fetchData();
    } catch (err: unknown) {
      console.error("Gcal Export Error:", err);
      const message = err instanceof Error ? err.message : String(err);
      setSyncStatusMsg(`同步失敗: ${message}`);
    } finally {
      setIsSyncingGcal(false);
    }
  };

  // --- Study & Task Handlers ---
  const handleCompleteTask = async (task: Task) => {
    if (task.note_pattern === "C" && task.type !== "practice") {
      setCompletingTask(task);
      setCompletingRating(3);
    } else {
      try {
        const res = await authFetch(`/api/tasks/${task.id}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ anchorOption }),
        });
        if (res.ok) {
          notifySuccess(
            lang === "zh-Hant"
              ? "已完成複習"
              : "Review completed",
          );
          await fetchData();
        } else {
          await notifyFailure(res);
        }
      } catch (err) {
        console.error("Error completing task:", err);
      }
    }
  };

  const handleRatingSubmit = async () => {
    if (!completingTask) return;
    try {
      const res = await authFetch(`/api/tasks/${completingTask.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating: completingRating,
          anchorOption,
          actualDate: toLocalDateStr(),
        }),
      });

      if (res.ok) {
        setCompletingTask(null);
        notifySuccess(
          lang === "zh-Hant"
            ? "已完成複習"
            : "Review completed",
        );
        await fetchData();
      } else {
        await notifyFailure(res);
      }
    } catch (err) {
      console.error("Error submitting rating:", err);
    }
  };

  const handleUncompleteTask = async (taskId: number) => {
    try {
      const res = await authFetch(`/api/tasks/${taskId}/uncomplete`, {
        method: "POST",
      });
      if (res.ok) {
        notifyInfo(lang === "zh-Hant" ? "已恢復為待辦任務" : "Task marked as pending");
        await fetchData();
      } else {
        await notifyFailure(res);
      }
    } catch (err) {
      console.error("Error uncompleting task:", err);
    }
  };

  const handleRescheduleTask = async (taskId: number, isoDate: string): Promise<string | null> => {
    try {
      const res = await authFetch(`/api/tasks/${taskId}/date`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduled_date: isoDate }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return typeof err.detail === "string" ? err.detail : `Failed (${res.status})`;
      }
      setActiveRevisionCardTask((prev) =>
        prev && prev.id === taskId ? { ...prev, scheduled_date: isoDate } : prev,
      );
      notifySuccess(
        lang === "zh-Hant" ? `已將排程調整至 ${isoDate}` : `Rescheduled to ${isoDate}`,
      );
      await fetchData();
      return null;
    } catch {
      return lang === "zh-Hant" ? "改日期失敗" : "Could not change the date";
    }
  };

  const handleClearCompleted = async () => {
    try {
      const res = await authFetch("/api/tasks/clear-completed", {
        method: "POST",
      });
      if (res.ok) {
        notifySuccess(
          lang === "zh-Hant"
            ? "已清除已完成任務"
            : "Completed tasks cleared",
        );
        await fetchData();
      } else {
        await notifyFailure(res);
      }
    } catch (err) {
      console.error("Error clearing completed:", err);
    }
  };

  // --- Calendar Date Generators ---
  const monthDays = useMemo(() => {
    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startIdx = firstDay.getDay();

    const days = [];
    const prevMonthLast = new Date(year, month, 0).getDate();
    for (let i = startIdx - 1; i >= 0; i--) {
      days.push({
        date: new Date(year, month - 1, prevMonthLast - i),
        isCurrentMonth: false,
      });
    }
    const currentMonthLast = new Date(year, month + 1, 0).getDate();
    for (let i = 1; i <= currentMonthLast; i++) {
      days.push({
        date: new Date(year, month, i),
        isCurrentMonth: true,
      });
    }
    const totalCells = Math.ceil(days.length / 7) * 7;
    const remaining = totalCells - days.length;
    for (let i = 1; i <= remaining; i++) {
      days.push({
        date: new Date(year, month + 1, i),
        isCurrentMonth: false,
      });
    }
    return days;
  }, [currentCalendarDate]);

  const selectedDateTasks = useMemo(() => {
    return tasks
      .filter((tk) => tk.scheduled_date === selectedDateStr && !(hideCompleted && tk.is_completed))
      .sort((a, b) => Number(a.is_completed) - Number(b.is_completed) || a.id - b.id);
  }, [tasks, selectedDateStr, hideCompleted]);

  const pendingTasksCount = useMemo(() => tasks.filter((tk) => !tk.is_completed).length, [tasks]);
  const dueTasksCount = useMemo(() => {
    const today = toLocalDateStr();
    return tasks.filter((tk) => !tk.is_completed && !tk.is_archived && tk.scheduled_date <= today).length;
  }, [tasks]);
  // A page opened from "More" goes back there; every other page goes back to today.
  const openedFromMore = phone && ["add_task", "stats", "schema", "coach"].includes(activeTab);
  const goUp = () => {
    setActiveTab("cover");
    setMobileMenuOpen(openedFromMore);
  };
  useBackLayer(activeTab !== "cover", goUp);

  return (
    <div className="min-h-screen md:h-screen md:overflow-hidden bg-[#f7f7f8] text-[#111827] flex flex-col md:flex-row font-sans" id="applet-root">
      {/* LEFT SIDEBAR PANEL */}
      <aside
        id="app-sidebar"
        className="hidden md:flex sticky top-0 w-72 h-screen z-50 bg-[#141518] text-[#d4d4d8] flex-col shrink-0 border-r border-white/[0.07]"
      >
        {/* Brand header */}
        <div className="px-5 py-6 border-b border-white/[0.07] flex items-center justify-between gap-2">
          <button
            onClick={() => setActiveTab("cover")}
            className="flex items-center gap-3 text-left group cursor-pointer min-w-0"
          >
            <img
              src="/favicon.svg"
              alt=""
              width={32}
              height={32}
              className="w-8 h-8 rounded-lg ring-1 ring-white/15 group-hover:ring-white/30 transition-all shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-[19px] leading-none font-bold text-white tracking-[-0.02em] font-display group-hover:opacity-85 transition-opacity">
                Mentorion
              </h1>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title={t.settings}
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Settings size={18} />
          </button>
        </div>

        {/* Navigation Section */}
        <nav className="p-4 md:py-3 flex-1 space-y-1.5 md:space-y-1 md:overflow-y-auto">
          <button
            onClick={() => setActiveTab("cover")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "cover"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <Sparkles size={18} strokeWidth={1.75} />
            <span>{t.navOverview}</span>
          </button>

          <button
            onClick={() => setActiveTab("reading")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "reading"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <BookOpen size={18} strokeWidth={1.75} />
            <span>{t.navReading}</span>
          </button>

          <button
            onClick={() => {
              setBankInitialFilter(null);
              setActiveTab("bank");
            }}
            className={`w-full flex items-center gap-3.5 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "bank"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <ListChecks size={18} strokeWidth={1.75} />
            <span>{t.navQuestionBank}</span>
          </button>

          <button
            onClick={() => {
              setActiveTab("calendar");
              setSelectedDateStr(toLocalDateStr());
            }}
            className={`w-full flex items-center justify-between px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "calendar"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <div className="flex items-center gap-3.5">
              <CalendarIcon size={18} strokeWidth={1.75} />
              <span>{t.navCalendar}</span>
            </div>
            {pendingTasksCount > 0 && (
              <span className={`text-xs font-mono ${activeTab === "calendar" ? "text-zinc-600" : "text-zinc-400"}`}>
                {pendingTasksCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("interleaved")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "interleaved"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <Shuffle size={18} strokeWidth={1.75} />
            <span>{t.navInterleaved}</span>
          </button>

          <button
            onClick={() => setActiveTab("add_task")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "add_task"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <PlusCircle size={18} strokeWidth={1.75} />
            <span>{t.navNewTask}</span>
          </button>

          <button
            onClick={() => setActiveTab("stats")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "stats"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <BarChart3 size={18} strokeWidth={1.75} />
            <span>{t.navStats}</span>
          </button>

          <button
            onClick={() => setActiveTab("schema")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left cursor-pointer ${
              activeTab === "schema"
                ? "bg-white text-zinc-900 shadow-sm"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
          >
            <Database size={18} strokeWidth={1.75} />
            <span>{t.navSchema}</span>
          </button>

          <div className="relative group">
            <button
              type="button"
              disabled={!llmAvailable}
              onClick={() => {
                if (llmAvailable) setActiveTab("coach");
              }}
              className={`w-full flex items-center justify-between gap-3 px-4 py-3 md:py-2 text-[15px] font-medium rounded-xl transition-all duration-200 ease-out text-left ${
                !llmAvailable
                  ? "text-zinc-500 bg-white/[0.02] cursor-not-allowed opacity-70"
                  : activeTab === "coach"
                    ? "bg-white text-zinc-900 shadow-sm cursor-pointer"
                    : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
              }`}
            >
              <div className="flex items-center gap-3.5">
                <Sparkles size={18} strokeWidth={1.75} />
                <span>{lang === "zh-Hant" ? "AI 導師" : "AI Mentor"}</span>
              </div>
              {!llmAvailable && <Lock size={14} className="text-zinc-500 shrink-0" />}
            </button>
            {!llmAvailable && (
              <div
                role="tooltip"
                className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-full left-0 mb-2 z-50 w-max max-w-xs rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 shadow-xl text-left"
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                  <Lock size={12} className="shrink-0 text-zinc-400" />
                  <span>
                    {lang === "zh-Hant"
                      ? "未偵測到任何 LLM API Key"
                      : "No LLM API key detected"}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-zinc-800/80 my-4" />

          <DailyModeSidebarCard
            status={dailyMode}
            lang={lang}
            onOpenSettings={() => setDailyModeOpen(true)}
          />
        </nav>

        {/* Sidebar footer: always visible, does not scroll with the navigation */}
        <div className="p-4 border-t border-zinc-800/80 flex flex-col space-y-2">
          {/* Study Load + Due Revisions widget */}
          <div className="px-3.5 py-3 rounded-xl bg-zinc-900/75 border border-zinc-800/80 text-[13px] space-y-2.5">
            <div
              className="space-y-1.5"
              title={
                lang === "zh-Hant"
                  ? "今日總學習量 = 推進（New +2 / Prac≥25 +1）+ 鞏固（Rev +1 / Prac<25 +1）"
                  : "Total Study Load = Progress (New +2, Prac≥25 +1) + Review (Rev +1, Prac<25 +1)"
              }
            >
              <div className="flex items-baseline justify-between gap-2 text-zinc-300">
                <span className="font-medium">{t.studyLoad}</span>
                <span className="font-mono text-lg leading-none text-white font-semibold tabular-nums">
                  {stats?.todayStudyLoad?.points ?? 0} pt
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 tabular-nums">
                <span>
                  {lang === "zh-Hant" ? "推進" : "Progress"} {stats?.todayStudyLoad?.corePoints ?? 0} pt
                </span>
                <span>
                  {lang === "zh-Hant" ? "鞏固" : "Review"} {stats?.todayStudyLoad?.electivePoints ?? 0} pt
                </span>
              </div>
              <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
                {stats?.todayStudyLoad?.newCount ?? 0} New · {stats?.todayStudyLoad?.revisionCount ?? 0} Rev · {stats?.todayStudyLoad?.practiceCount ?? 0} Prac
              </div>
            </div>

            {stats && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-zinc-300">
                    <span className="font-medium">
                      {lang === "zh-Hant" ? "今日到期複習" : "Due Revisions"}
                    </span>
                    <span className="font-mono text-white font-semibold">
                      {stats.todayDueRevisionsCompleted ?? 0} / {stats.todayDueRevisionsTotal ?? 0}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-zinc-400 transition-all duration-300"
                      style={{
                        width: `${
                          (stats.todayDueRevisionsTotal ?? 0) > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  ((stats.todayDueRevisionsCompleted ?? 0) /
                                    (stats.todayDueRevisionsTotal ?? 1)) *
                                    100,
                                ),
                              )
                            : 100
                        }%`,
                      }}
                    />
                  </div>
                </div>

                <div className="pt-2 space-y-1 border-t border-zinc-800/80 font-mono text-xs text-zinc-400">
                  <div className="flex justify-between items-center gap-2">
                    <span>{t.deficit}</span>
                    {dailyMode && dailyMode.phase !== "off" ? (
                      <span className={dailyMode.debt > 0 ? "text-white font-semibold" : "text-zinc-200"}>
                        {dailyMode.debt} pt
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDailyModeOpen(true)}
                        className="font-sans text-[11px] text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
                      >
                        {t.dailyModeOffHint}
                      </button>
                    )}
                  </div>
                  <div className="flex justify-between">
                    <span>{t.overdue}</span>
                    <span className="text-zinc-200">{stats.overdueCount}</span>
                  </div>
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            id="sidebar-quick-notes-btn"
            onClick={() => setQuickNotesOpen(true)}
            className="w-full py-2 px-3 bg-zinc-950/60 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-100 border border-zinc-800/80 text-xs font-medium rounded-xl transition-colors flex items-center justify-between gap-2 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <NotebookPen size={14} strokeWidth={1.8} />
              <span>{t.navQuickNotes}</span>
            </span>
            <span className="hidden md:inline text-[10px] font-mono text-zinc-500">⌘.</span>
          </button>
          <button
            type="button"
            id="sidebar-help-btn"
            onClick={() => setHelpOpen(true)}
            aria-label={lang === "zh-Hant" ? "使用手冊與 AI 協助" : "User Guide & AI Help"}
            className="w-full py-2 px-3 bg-zinc-950/60 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-100 border border-zinc-800/80 text-xs font-medium rounded-xl transition-colors flex items-center justify-between gap-2 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Info size={14} strokeWidth={1.8} />
              <span>{lang === "zh-Hant" ? "使用手冊 · AI 協助" : "User Guide · AI Help"}</span>
            </span>
            <span className="text-[10px] font-mono text-zinc-500">Info</span>
          </button>
        </div>
      </aside>

      <MobileNav
        activeTab={activeTab}
        menuOpen={mobileMenuOpen}
        dueCount={dueTasksCount}
        lang={lang}
        onSelectTab={(tab) => {
          setMobileMenuOpen(false);
          if (tab === "bank") setBankInitialFilter(null);
          setActiveTab(tab);
        }}
        onToggleMenu={() => setMobileMenuOpen((open) => !open)}
      />

      {phone && <QuickNotesButton lang={lang} place={activeTab === "interleaved" || activeTab === "bank" ? "raised" : "page"} />}

      {phone && mobileMenuOpen && (
        <PhoneMorePage
          lang={lang}
          llmAvailable={llmAvailable}
          dailyModeOn={Boolean(dailyMode && dailyMode.phase !== "off")}
          onClose={() => setMobileMenuOpen(false)}
          onNavigateTab={setActiveTab}
          onOpenDailyMode={() => setDailyModeOpen(true)}
          onOpenHelp={() => setHelpOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {/* RIGHT MAIN WORKSPACE */}
      <main className="flex-1 flex flex-col min-w-0 pb-[var(--mobile-nav-h)] md:h-screen md:overflow-hidden" id="app-workspace">
        <OfflineStatusBar lang={lang} onOpenSettings={() => setSettingsOpen(true)} />
        <div
          id={WORKSPACE_SCROLL_CONTAINER_ID}
          className="flex-1 max-md:overflow-x-clip md:overflow-y-auto [overflow-anchor:none]"
        >
          {waiting ? (
            <div className="p-4 sm:p-8 md:p-12 flex flex-col items-center justify-center h-96 text-zinc-400">
              <Loader2 size={24} className="animate-spin mb-3" />
              <p className="text-xs tracking-wide">Loading Mentorion...</p>
            </div>
          ) : (
            <div className="p-4 max-md:pt-[max(1rem,env(safe-area-inset-top))] md:p-12">
              {(!phone || activeTab === "cover") && (
                <DailyModeBanner status={dailyMode} lang={lang} onScheduleOn={scheduleNewTaskOn} />
              )}

              {phone && (openedFromMore || activeTab === "calendar") && (
                <button type="button" onClick={goUp} className="-ml-1.5 -mt-2 mb-1 inline-flex min-h-11 items-center gap-1 pr-3 text-sm font-medium text-zinc-600">
                  <ChevronLeft size={18} />
                  {openedFromMore ? (lang === "zh-Hant" ? "更多" : "More") : lang === "zh-Hant" ? "今天" : "Today"}
                </button>
              )}
              <Suspense fallback={<ViewLoadingFallback />}>
                {activeTab === "cover" && phone && (
                  <TodayView
                    loaded={tasksLoaded}
                    onRetry={() => void fetchData()}
                    tasks={tasks}
                    stats={stats}
                    lang={lang}
                    onOpenTask={(task) => {
                      setRevisionCardInitialMode("note");
                      setActiveRevisionCardTask(task);
                    }}
                    onOpenPractice={() => setActiveTab("interleaved")}
                    onOpenCalendar={(date) => {
                      setSelectedDateStr(date);
                      setCurrentCalendarDate(new Date(`${date}T00:00:00`));
                      setActiveTab("calendar");
                    }}
                  />
                )}
                {activeTab === "cover" && !phone && (
                  <OverviewView
                    notesCount={notes.length}
                    pendingTasksCount={pendingTasksCount}
                    stats={stats}
                    dailyMode={dailyMode}
                    llmAvailable={llmAvailable}
                    lang={lang}
                    onOpenDailyModeSettings={() => setDailyModeOpen(true)}
                    onNavigateTab={(tab) => setActiveTab(tab)}
                  />
                )}

                {activeTab === "calendar" && (
                  <CalendarScheduleView
                    tasks={tasks}
                    currentCalendarDate={currentCalendarDate}
                    onChangeCalendarDate={setCurrentCalendarDate}
                    monthDays={monthDays}
                    selectedDateStr={selectedDateStr}
                    onSelectDateStr={setSelectedDateStr}
                    selectedDateTasks={selectedDateTasks}
                    hideCompleted={hideCompleted}
                    onToggleHideCompleted={toggleHideCompleted}
                    lang={lang}
                    onClearCompleted={handleClearCompleted}
                    onOpenRevisionCard={(task) => {
                      setRevisionCardInitialMode("note");
                      setActiveRevisionCardTask(task);
                    }}
                    onCompleteTask={handleCompleteTask}
                    onUncompleteTask={handleUncompleteTask}
                    onGoToAddTask={() => setActiveTab("add_task")}
                  />
                )}

                {activeTab === "add_task" && (
                  <NewTaskView
                    notes={notes}
                    tasks={tasks}
                    lang={lang}
                    taskType={newTaskType}
                    onTaskTypeChange={setNewTaskType}
                    firstDate={newTaskFirstDate}
                    onFirstDateChange={setNewTaskFirstDate}
                    authFetch={authFetch}
                    onScheduled={async (scheduledDate) => {
                      await fetchData();
                      setActiveTab("calendar");
                      setSelectedDateStr(scheduledDate);
                    }}
                    onCancel={() => setActiveTab("calendar")}
                    onNavigateTab={(tab) => setActiveTab(tab)}
                  />
                )}

                {(activeTab === "stats" || activeTab === "cover") &&
                  offlineStatus.enabled &&
                  offlineStatus.syncedAt &&
                  (offlineStatus.problem || offlineStatus.pending > 0) && (
                    <p id="stats-as-of" className="mt-4 text-xs text-zinc-500">
                      {lang === "zh-Hant"
                        ? `統計是上次同步時的數字（${new Date(offlineStatus.syncedAt).toLocaleString("zh-TW")}）`
                        : `Statistics as of the last sync (${new Date(offlineStatus.syncedAt).toLocaleString("en")})`}
                    </p>
                  )}

                {activeTab === "stats" && (
                  <StatsView
                    stats={stats}
                    filteredStats={filteredStats}
                    selectedTags={selectedStatsTags}
                    onSelectedTagsChange={setSelectedStatsTags}
                    showTagBreakdown={showTagBreakdown}
                    onToggleTagBreakdown={() => setShowTagBreakdown((v) => !v)}
                    lang={lang}
                  />
                )}

                {activeTab === "reading" && (
                  <EditorialReaderView
                    notes={notes}
                    tasks={tasks}
                    lang={lang}
                    llmAvailable={llmAvailable}
                    onNoteCreated={fetchData}
                    onOpenQuestionBank={openQuestionBank}
                    onPracticeLogged={() => fetchData()}
                    onOpenRevisionTask={(task) => {
                      setRevisionCardInitialMode("setup");
                      setActiveRevisionCardTask(task);
                    }}
                    onCopyQuizPrompt={(note) => {
                      const prompt = `請根據以下筆記內容，為我設計 3 題主動回憶測驗（包含 2 題簡答題與 1 題情境應用題），並在我作答後逐題給予回饋：\n\n# ${note.title}\n\n${note.content}`;
                      void copyToClipboard(prompt).then((ok) => {
                        if (ok) {
                          notifySuccess(
                            lang === "zh-Hant"
                              ? "已複製，貼到 ChatGPT 等 AI 就會開始考你"
                              : "Copied. Paste it into an AI chat to be quizzed",
                          );
                        } else {
                          notifyError(
                            lang === "zh-Hant"
                              ? "無法存取剪貼簿，請手動複製"
                              : "Clipboard unavailable; please copy manually.",
                          );
                        }
                      });
                    }}
                  />
                )}

                {activeTab === "bank" && (
                  <QuestionBankView
                    key={bankFilterKey}
                    notes={notes}
                    lang={lang}
                    initialFilter={bankInitialFilter}
                    onRefresh={fetchData}
                  />
                )}

                {activeTab === "interleaved" && (
                  <InterleavedPracticeView
                    notes={notes}
                    tasks={tasks}
                    lang={lang}
                    onRefresh={fetchData}
                  />
                )}

                {activeTab === "schema" && (
                  <SchemaSourcePanel lang={lang} onImported={() => void fetchData()} />
                )}

                {activeTab === "coach" && (
                  <CoachPanel notes={notes} lang={lang} onRefreshData={fetchData} />
                )}

                {activeTab === "sync" && (
                  <div className="max-w-xl mx-auto bg-white rounded-3xl border border-zinc-200/75 p-6 sm:p-8 text-left shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-6 mentorion-view-enter" id="view-sync">
                    <div className="flex items-center space-x-3 border-b border-zinc-200/75 pb-4">
                      <div className="p-3 bg-zinc-100 text-zinc-900 rounded-2xl">
                        <FolderSync size={22} />
                      </div>
                      <div>
                        <h3 className="font-bold text-zinc-900 text-sm font-display">Google Calendar 連接主控台</h3>
                        <p className="text-[10px] text-zinc-400 uppercase font-semibold tracking-wider">Sync with cloud calendar</p>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {googleUser && (
                        <div className="bg-zinc-50 p-4 rounded-2xl flex items-center space-x-3.5 border border-zinc-200/75 text-xs">
                          {googleUser.photoURL && (
                            <img
                              src={googleUser.photoURL}
                              alt="avatar"
                              className="w-10 h-10 rounded-full border border-zinc-200"
                              referrerPolicy="no-referrer"
                            />
                          )}
                          <div>
                            <p className="font-bold text-zinc-900">{googleUser.displayName}</p>
                            <p className="text-zinc-500 font-mono">{googleUser.email}</p>
                          </div>
                        </div>
                      )}

                      <div className="text-xs text-zinc-600 leading-relaxed space-y-2">
                        <p>
                          您可以將 Mentorion 行事曆上的「新學 (New)」與「複習 (Revision)」任務，<strong>一鍵同步</strong> 匯出至您的 Google Calendar 行事曆中。
                        </p>
                        <p>
                          同步後，Google 日曆上將會在對應的日期與時段為您產生完整的複習提醒！
                        </p>
                      </div>

                      {syncStatusMsg && (
                        <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-xl text-[11px] text-zinc-700 font-semibold font-mono">
                          {syncStatusMsg}
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row gap-3 pt-4">
                        {!googleAccessToken ? (
                          <button
                            onClick={handleConnectGoogle}
                            className="w-full py-3 bg-zinc-950 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
                          >
                            <FolderSync size={14} />
                            <span>連接 Google Calendar 帳戶</span>
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={handleExportToGcal}
                              disabled={isSyncingGcal}
                              className="w-full py-3 bg-zinc-950 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl transition-all flex items-center justify-center space-x-1.5 disabled:opacity-50 cursor-pointer"
                            >
                              {isSyncingGcal ? <Loader2 size={14} className="animate-spin" /> : <FolderSync size={14} />}
                              <span>一鍵同步排程至 Google Calendar</span>
                            </button>
                            <button
                              onClick={() => {
                                setGoogleAccessToken(null);
                                setGoogleUser(null);
                                setSyncStatusMsg("已成功解除 Google 帳戶連接。");
                              }}
                              className="w-full py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-semibold text-xs rounded-xl transition-all cursor-pointer"
                            >
                              取消連結
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </Suspense>
            </div>
          )}
        </div>
      </main>

      {/* --- MODAL: ACTIVE RECALL REVISION CARD --- */}
      {activeRevisionCardTask && (() => {
        const matchedNote = notes.find((n) => n.id === activeRevisionCardTask.note_id) ?? {
          id: activeRevisionCardTask.note_id,
          title: activeRevisionCardTask.note_title,
          content: activeRevisionCardTask.note_content,
          tags: activeRevisionCardTask.note_tags,
          type: activeRevisionCardTask.note_type,
          pattern: activeRevisionCardTask.note_pattern,
          created_at: "",
          first_date: activeRevisionCardTask.note_first_date,
          ease_factor: activeRevisionCardTask.ease_factor || 2.5,
          interval_days: activeRevisionCardTask.interval_days || 0,
          repetitions: activeRevisionCardTask.repetitions || 0,
        };
        return (
          <Suspense fallback={null}>
            <RevisionCardModal
              task={activeRevisionCardTask}
              note={matchedNote}
              allTasks={tasks}
              lang={lang}
              anchorOption={anchorOption}
              initialMode={revisionCardInitialMode}
              onAnchorOptionChange={setAnchorOption}
              onClose={() => {
                setActiveRevisionCardTask(null);
                setRevisionCardInitialMode("note");
              }}
              onRefresh={fetchData}
              onRescheduleTask={handleRescheduleTask}
            />
          </Suspense>
        );
      })()}

      {/* --- MODAL: COMPLETE WITH FOUR-LEVEL GRADE POPUP (Pattern C Only) --- */}
      <ModalShell
        open={Boolean(completingTask)}
        tier="base"
        onClose={() => setCompletingTask(null)}
      >
        {completingTask && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl shadow-2xl border border-zinc-200/80 max-w-md w-full overflow-hidden text-left"
          >
            <div className="flex justify-between items-center p-5 border-b border-zinc-200/75 bg-zinc-50/75">
              <div className="flex items-center space-x-2">
                <Sparkles size={16} className="text-zinc-900" />
                <h3 className="font-bold text-zinc-900 text-xs uppercase tracking-widest font-display">
                  {lang === "zh-Hant" ? "這次記得多少？" : "How well did you recall it?"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCompletingTask(null)}
                className="text-zinc-400 hover:text-zinc-700 p-1 rounded-lg transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="space-y-1">
                <p className="text-[10px] text-zinc-500 font-bold uppercase tracking-widest">
                  {tagText(completingTask.note_tags, lang)}
                </p>
                <h4 className="text-base font-bold text-zinc-900 leading-snug">
                  {completingTask.note_title}
                </h4>
              </div>

              <div className="bg-zinc-50 border border-zinc-200/75 p-4 rounded-2xl text-[11px] text-zinc-600 leading-relaxed space-y-1">
                {REVIEW_GRADES.map((g) => (
                  <p key={g}>
                    <strong>{g} {reviewGradeLabel(g, lang)}</strong>：{reviewGradeHint(g, lang)}
                  </p>
                ))}
                <p className="text-zinc-400">
                  {lang === "zh-Hant"
                    ? "FSRS 依評分排下次複習，最長 180 天，之後繼續輪替。"
                    : "FSRS schedules the next review from your grade (max 180 days, then keeps rotating)."}
                </p>
              </div>

              <div className="grid grid-cols-4 gap-2.5 pt-2">
                {REVIEW_GRADES.map((ratingVal) => (
                  <button
                    key={ratingVal}
                    type="button"
                    onClick={() => setCompletingRating(ratingVal)}
                    className={`h-14 rounded-2xl border flex flex-col items-center justify-center transition-all cursor-pointer ${
                      completingRating === ratingVal
                        ? "border-zinc-950 bg-zinc-950 text-white font-bold shadow-sm"
                        : "border-zinc-200 hover:border-zinc-400 text-zinc-600 hover:bg-zinc-50"
                    }`}
                  >
                    <span className="text-lg leading-none font-display">{ratingVal}</span>
                    <span
                      className={`text-[9px] font-semibold mt-1 ${
                        completingRating === ratingVal ? "text-zinc-300" : "text-zinc-400"
                      }`}
                    >
                      {reviewGradeLabel(ratingVal, lang)}
                    </span>
                  </button>
                ))}
              </div>

              <div className="pt-4 border-t border-zinc-200/75 space-y-2">
                <span className="text-[10px] text-zinc-500 font-bold uppercase tracking-wider block">
                  計算下次複習的基準日 (Anchor Date)
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setAnchorOption("B")}
                    className={`py-2.5 px-3 rounded-xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                      anchorOption === "B"
                        ? "border-zinc-950 bg-zinc-50 text-zinc-950 font-semibold"
                        : "border-zinc-200 hover:bg-zinc-50 text-zinc-500"
                    }`}
                  >
                    <span className="font-bold">以原訂排程日為準</span>
                    <span className="text-[10px] text-zinc-400 mt-0.5">不因拖延打亂規律</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAnchorOption("A")}
                    className={`py-2.5 px-3 rounded-xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                      anchorOption === "A"
                        ? "border-zinc-950 bg-zinc-50 text-zinc-950 font-semibold"
                        : "border-zinc-200 hover:bg-zinc-50 text-zinc-500"
                    }`}
                  >
                    <span className="font-bold">以實際完成日為準 (今天)</span>
                    <span className="text-[10px] text-zinc-400 mt-0.5">今天起算複習間隔</span>
                  </button>
                </div>
              </div>

              <div className="flex gap-2.5 pt-3">
                <button
                  type="button"
                  onClick={() => setCompletingTask(null)}
                  className="w-1/2 py-3 border border-zinc-200 text-zinc-600 hover:bg-zinc-50 font-semibold text-xs rounded-xl transition-all cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleRatingSubmit}
                  className="w-1/2 py-3 bg-zinc-950 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl transition-all cursor-pointer"
                >
                  確認並登錄評分
                </button>
              </div>
            </div>
          </div>
        )}
      </ModalShell>

      <DailyModeSettingsModal
        open={dailyModeOpen}
        status={dailyMode}
        lang={lang}
        onClose={() => setDailyModeOpen(false)}
        onSave={saveDailyMode}
      />

      <Suspense fallback={null}>
      {settingsOpen && <SettingsModal
        open
        lang={lang}
        onChangeLang={handleChangeLang}
        onLlmStatusChanged={refreshLlmStatus}
        calendarConnected={Boolean(googleAccessToken)}
        onOpenCalendar={openCalendarSync}
        onClose={() => setSettingsOpen(false)}
      />}
      {helpOpen && <HelpModal open lang={lang} onClose={() => setHelpOpen(false)} />}
      {quickNotesUsed && (
        <QuickNotes open={quickNotesOpen} lang={lang} authFetch={authFetch} onClose={() => setQuickNotesOpen(false)} />
      )}
      </Suspense>
    </div>
  );
}
