import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { Note, Task, JournalEvent, StatsResponse, CategoryStat, DailyModeSettings, DailyModeStatus } from "./types";
import { useAuth } from "./context/AuthContext";
import { authApi } from "./api/auth";
import { EditorialReaderView } from "./components/EditorialReaderView";
import { SchemaSourcePanel } from "./components/SchemaSourcePanel";
import { CoachPanel } from "./components/CoachPanel";
import { RevisionCardModal } from "./components/RevisionCardModal";
import { InterleavedPracticeView } from "./components/InterleavedPracticeView";
import { ActivityHeatmap } from "./components/ActivityHeatmap";
import { CustomSelect } from "./components/CustomSelect";
import { SettingsModal } from "./components/SettingsModal";
import {
  DailyModeBanner,
  DailyModeSettingsModal,
  DailyModeSidebarCard,
} from "./components/DailyModePanel";
import { GenreFilterDropdown } from "./components/GenreFilterDropdown";
import { ConfirmDialog, ToastBanner, type ToastMessage } from "./components/FeedbackOverlay";
import { MENTORION_COPY, type MentorionLang } from "./i18n";
import { toLocalDateStr } from "./utils/date";
import {
  Database,
  Settings,
  BookMarked, 
  Calendar as CalendarIcon, 
  BarChart3, 
  Plus, 
  X,
  Sparkles,
  Lock,
  Loader2,
  BrainCircuit,
  MessageSquare,
  Bookmark,
  CheckCircle2,
  Trash2,
  CalendarDays,
  PlusCircle,
  TrendingUp,
  AlertTriangle,
  FolderSync,
  Clock,
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  Sliders,
  Check,
  RotateCcw,
  BookOpen,
  Shuffle
} from "lucide-react";
import { initializeApp } from "firebase/app";
import { getAuth, signInWithPopup, GoogleAuthProvider, UserCredential } from "firebase/auth";
import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer } from "recharts";

// Load Firebase configuration
import firebaseConfig from "../firebase-applet-config.json";

// Initialize Firebase
const firebaseApp = initializeApp(firebaseConfig);
const firebaseAuth = getAuth(firebaseApp);

export default function App() {
  const { token } = useAuth();

  // Custom fetch wrapper injecting Bearer token if present (local single-user mode by default)
  const authFetch = async (url: string, options: RequestInit = {}) => {
    const headers = { ...options.headers } as any;
    if (token && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return fetch(url, { ...options, headers });
  };

  // Sidebar tab state & language setting
  const [activeTab, setActiveTab] = useState<"cover" | "reading" | "calendar" | "interleaved" | "add_task" | "stats" | "schema" | "coach" | "sync">("cover");
  const [lang, setLang] = useState<MentorionLang>(() =>
    localStorage.getItem("mentorion-lang") === "en" ? "en" : "zh-Hant",
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [llmAvailable, setLlmAvailable] = useState<boolean>(false);
  const t = MENTORION_COPY[lang];

  const refreshLlmStatus = () => {
    fetch("/api/llm/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setLlmAvailable(Boolean(data.available));
      })
      .catch(() => {
        setLlmAvailable(false);
      });
  };

  useEffect(() => {
    refreshLlmStatus();
  }, []);

  const handleChangeLang = (next: MentorionLang) => {
    setLang(next);
    localStorage.setItem("mentorion-lang", next);
  };
  
  // Google API credential
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [googleUser, setGoogleUser] = useState<any | null>(null);
  const [isSyncingGcal, setIsSyncingGcal] = useState(false);
  const [syncStatusMsg, setSyncStatusMsg] = useState("");

  // Data State
  const [notes, setNotes] = useState<Note[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<JournalEvent[]>([]);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [dailyMode, setDailyMode] = useState<DailyModeStatus | null>(null);
  const [dailyModeOpen, setDailyModeOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  // Calendar view parameters
  const [currentCalendarDate, setCurrentCalendarDate] = useState<Date>(new Date());
  // Review Journal: hide completed tasks in the calendar (display only, never deletes; persisted locally)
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
  const [selectedDateStr, setSelectedDateStr] = useState<string>(
    toLocalDateStr()
  );

  // Modals / Detail Card Popups state
  const [activeRevisionCardTask, setActiveRevisionCardTask] = useState<Task | null>(null);
  const [revisionCardInitialMode, setRevisionCardInitialMode] = useState<"note" | "setup">("note");
  const [revisionModalMode, setRevisionModalMode] = useState<"note" | "quiz">("note");
  const [revisionRating, setRevisionRating] = useState<number>(4);
  const [submittingRevision, setSubmittingRevision] = useState<boolean>(false);
  const [completingTask, setCompletingTask] = useState<Task | null>(null);
  const [completingRating, setCompletingRating] = useState<number>(5);
  const [anchorOption, setAnchorOption] = useState<"A" | "B">("B");
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [selectedStatsGenres, setSelectedStatsGenres] = useState<string[]>([]);
  const [filteredStats, setFilteredStats] = useState<StatsResponse | null>(null);
  const [showGenreBreakdown, setShowGenreBreakdown] = useState(false);

  const showToast = useCallback((text: string, tone: "default" | "error" = "default") => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Form State for scheduling a task from an existing Library note
  const [selectedLibraryNoteId, setSelectedLibraryNoteId] = useState<string>("");
  const [selectedNoteQuestionCount, setSelectedNoteQuestionCount] = useState<number | null>(null);
  const [checkingQuestions, setCheckingQuestions] = useState(false);
  const [generatingForTask, setGeneratingForTask] = useState(false);
  const [taskQuestionMsg, setTaskQuestionMsg] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskContent, setNewTaskContent] = useState("");
  const [newTaskCategory, setNewTaskCategory] = useState("Other");
  const [newTaskType, setNewTaskType] = useState<"new" | "practice">("new");
  const [newTaskPattern, setNewTaskPattern] = useState<"A" | "B" | "C">("C");
  const [newTaskFirstDate, setNewTaskFirstDate] = useState(toLocalDateStr());
  const [newTaskIsAllDay, setNewTaskIsAllDay] = useState(true);
  const [newTaskStartTime, setNewTaskStartTime] = useState("09:00");
  const [newTaskEndTime, setNewTaskEndTime] = useState("10:00");
  const [isSubmittingTask, setIsSubmittingTask] = useState(false);

  // Reassuring Mentor quotes
  const [activeTipIdx, setActiveTipIdx] = useState(0);
  const mentorTips = [
    "「複習黃金規律」：Pattern A ($2^n$) 與 Pattern B ($3^n$) 能預先將長期複習排定，而 Pattern C (SM-2) 能完美配合您的記憶熟悉度！",
    "「小步前進」：每日制定 5 點積分的新任務/練習，長期累積能發揮驚人的記憶複利效應。",
    "「主動召回」：點擊行事曆事件，檢視「複習資訊卡」即可迅速查閱該單元的學習足跡、難易度乘數(EF)與歷史紀錄！",
    "「軌跡移轉」：臨時有狀況？使用 Trajectory Shift 即可將該主題後續的所有複習日程整體向後平移！"
  ];

  // Check existing questions in SQLite + centralized questions.json whenever selected Library note changes in New Task
  useEffect(() => {
    if (activeTab !== "add_task" || notes.length === 0) return;
    const targetId = Number(selectedLibraryNoteId || notes[0]?.id);
    if (!targetId) return;
    let cancelled = false;
    setCheckingQuestions(true);
    setTaskQuestionMsg(null);
    authFetch("/api/quiz/load", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note_id: targetId, generate_if_empty: false }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setSelectedNoteQuestionCount((data.questions || []).length);
        }
      })
      .catch(() => {
        if (!cancelled) setSelectedNoteQuestionCount(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingQuestions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedLibraryNoteId, notes]);

  // Cycle mentor tips
  useEffect(() => {
    const tipInterval = setInterval(() => {
      setActiveTipIdx((prev) => (prev + 1) % mentorTips.length);
    }, 10000);
    return () => clearInterval(tipInterval);
  }, []);

  // Fetch all V2 study & schedule data
  const fetchData = async () => {
    try {
      const [notesRes, tasksRes, eventsRes, statsRes, dailyModeRes] = await Promise.all([
        authFetch("/api/notes").then((r) => r.json()),
        authFetch("/api/tasks?hideArchived=1").then((r) => r.json()),
        authFetch("/api/events").then((r) => r.json()),
        authFetch("/api/stats").then((r) => r.json()),
        authFetch("/api/daily-mode").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);

      if (Array.isArray(notesRes)) setNotes(notesRes);
      if (Array.isArray(tasksRes)) setTasks(tasksRes);
      if (Array.isArray(eventsRes)) setEvents(eventsRes);
      if (statsRes && !statsRes.error) setStats(statsRes);
      if (dailyModeRes && dailyModeRes.phase) setDailyMode(dailyModeRes as DailyModeStatus);
    } catch (err) {
      console.error("Error fetching data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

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
    if (selectedStatsGenres.length === 0) {
      setFilteredStats(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams();
    for (const genre of selectedStatsGenres) {
      params.append("genres", genre);
    }
    authFetch(`/api/stats?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && !data.error) {
          setFilteredStats(data as StatsResponse);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedStatsGenres, stats]);

  // --- Google Calendar OAuth & Sync ---
  const handleConnectGoogle = async () => {
    try {
      setSyncStatusMsg("正在開啟 Google 授權視窗...");
      const provider = new GoogleAuthProvider();
      provider.addScope("https://www.googleapis.com/auth/calendar");
      provider.addScope("https://www.googleapis.com/auth/calendar.events");
      
      const result: UserCredential = await signInWithPopup(firebaseAuth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken;

      if (token) {
        setGoogleAccessToken(token);
        setGoogleUser(result.user);
        setSyncStatusMsg("Google 帳戶已成功連接，隨時可以同步月曆！");
        setActiveTab("sync");
      } else {
        setSyncStatusMsg("未能成功取得 Google 授權憑證。");
      }
    } catch (error: any) {
      console.error("Google Auth Error:", error);
      setSyncStatusMsg(`授權失敗: ${error.message}`);
    }
  };

  // Export current schedule tasks directly to Google Calendar
  const handleExportToGcal = async () => {
    if (!googleAccessToken) {
      showToast(
        lang === "zh-Hant"
          ? "請先連接您的 Google 帳戶。"
          : "Please connect your Google account first.",
        "error",
      );
      return;
    }

    setIsSyncingGcal(true);
    setSyncStatusMsg("正在將您的學習與複習任務同步至 Google Calendar...");

    try {
      let successCount = 0;
      // Filter upcoming uncompleted tasks or all tasks
      const pendingTasks = tasks.filter(t => !t.is_completed);

      for (const t of pendingTasks) {
        const eventBody = {
          summary: `[複習] ${t.note_title}`,
          description: `Mentorion 間隔記憶複習\n分類：${t.note_category}\n學習類型：${t.note_type}\n複習模式：${t.note_pattern}\n難易度乘數(EF)：${t.ease_factor || 'N/A'}\n這是第 ${t.revision_number} 次複習任務。`,
          start: t.time_start 
            ? { dateTime: `${t.scheduled_date}T${t.time_start}:00`, timeZone: "Asia/Taipei" }
            : { date: t.scheduled_date },
          end: t.time_end
            ? { dateTime: `${t.scheduled_date}T${t.time_end}:00`, timeZone: "Asia/Taipei" }
            : { date: t.scheduled_date },
        };

        const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${googleAccessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(eventBody)
        });

        if (res.ok) {
          const gcalEvent = await res.json();
          // Update task with Google event ID
          await authFetch(`/api/tasks/${t.id}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ gcalEventId: gcalEvent.id })
          });
          successCount++;
        }
      }

      setSyncStatusMsg(`同步完成！已成功將 ${successCount} 個待辦複習任務匯出至 Google Calendar。`);
      await fetchData();
    } catch (err: any) {
      console.error("Gcal Export Error:", err);
      setSyncStatusMsg(`同步失敗: ${err.message}`);
    } finally {
      setIsSyncingGcal(false);
    }
  };

  // --- Study & Task Handlers ---

  // Create a new task (Note / Practice)
  const handleCreateTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle) return;

    setIsSubmittingTask(true);
    try {
      const body = {
        title: newTaskTitle,
        content: newTaskContent,
        category: newTaskCategory,
        type: newTaskType,
        pattern: newTaskPattern,
        first_date: newTaskFirstDate,
        time_start: newTaskIsAllDay ? null : newTaskStartTime,
        time_end: newTaskIsAllDay ? null : newTaskEndTime,
      };

      const res = await authFetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });

      if (res.ok) {
        setNewTaskTitle("");
        setNewTaskContent("");
        setNewTaskCategory("Other");
        setNewTaskType("new");
        setNewTaskPattern("C");
        setNewTaskIsAllDay(true);
        await fetchData();
        setActiveTab("calendar");
      }
    } catch (err) {
      console.error("Error creating task:", err);
    } finally {
      setIsSubmittingTask(false);
    }
  };

  // Complete task
  const handleCompleteTask = async (task: Task) => {
    if (task.note_pattern === "C" && task.type !== "practice") {
      // Need SM-2 Rating popup
      setCompletingTask(task);
      setCompletingRating(5);
    } else {
      // Standard completion
      try {
        const res = await authFetch(`/api/tasks/${task.id}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ anchorOption })
        });
        if (res.ok) {
          await fetchData();
        }
      } catch (err) {
        console.error("Error completing task:", err);
      }
    }
  };

  // Submit Rating for Pattern C / SM-2
  const handleRatingSubmit = async () => {
    if (!completingTask) return;
    try {
      const res = await authFetch(`/api/tasks/${completingTask.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating: completingRating,
          anchorOption,
          actualDate: toLocalDateStr()
        })
      });

      if (res.ok) {
        setCompletingTask(null);
        await fetchData();
      }
    } catch (err) {
      console.error("Error submitting rating:", err);
    }
  };

  // Uncomplete task
  const handleUncompleteTask = async (taskId: number) => {
    try {
      const res = await authFetch(`/api/tasks/${taskId}/uncomplete`, {
        method: "POST"
      });
      if (res.ok) {
        await fetchData();
      }
    } catch (err) {
      console.error("Error uncompleting task:", err);
    }
  };

  // Trajectory Shift for all future tasks of a canonical note
  const handleTrajectoryShift = (noteId: number, days: number) => {
    const actionStr = days > 0 ? `延後 ${days} 天` : `提前 ${Math.abs(days)} 天`;
    setConfirmState({
      title: lang === "zh-Hant" ? "移轉複習排程" : "Shift Schedule",
      message:
        lang === "zh-Hant"
          ? `確定要將此主題後續的所有未完成複習任務日程 ${actionStr} 嗎？`
          : `Shift all upcoming pending tasks for this topic by ${days} day(s)?`,
      confirmLabel: lang === "zh-Hant" ? "確認移轉" : "Shift",
      onConfirm: async () => {
        try {
          const res = await authFetch("/api/tasks/shift-trajectory", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ noteId, shiftDays: days })
          });

          if (res.ok) {
            showToast(
              lang === "zh-Hant"
                ? "已更新後續所有複習排程。"
                : "Updated all upcoming review schedules.",
            );
            // Update local detail card if open
            if (activeRevisionCardTask && activeRevisionCardTask.note_id === noteId) {
              setActiveRevisionCardTask(prev => {
                if (!prev) return null;
                const updatedDate = new Date(prev.scheduled_date + "T00:00:00");
                updatedDate.setDate(updatedDate.getDate() + days);
                return {
                  ...prev,
                  scheduled_date: toLocalDateStr(updatedDate)
                };
              });
            }
            await fetchData();
          }
        } catch (err) {
          console.error("Error shifting trajectory:", err);
        }
      },
    });
  };

  // Move a single pending task to another day (past dates allowed, e.g. to back-fill Daily Study Mode debt)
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
      await fetchData();
      return null;
    } catch {
      return lang === "zh-Hant" ? "改日期失敗" : "Could not change the date";
    }
  };

  // Manually tune a note's SM-2 Ease Factor (1.30 - 3.00)
  const handleUpdateEaseFactor = async (noteId: number, nextEf: number) => {
    const clamped = Math.max(1.3, Math.min(3.0, Math.round(nextEf * 100) / 100));
    setActiveRevisionCardTask((prev) =>
      prev && prev.note_id === noteId ? { ...prev, ease_factor: clamped } : prev,
    );
    try {
      const res = await authFetch(`/api/notes/${noteId}/ease-factor`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ease_factor: clamped }),
      });
      if (res.ok) {
        await fetchData();
      }
    } catch (err) {
      console.error("Error updating ease factor:", err);
    }
  };

  // Complete the active revision task from inside the Revision Card quiz flow (updates SM-2 & schedules single next review)
  const handleCompleteFromRevisionCard = async () => {
    if (!activeRevisionCardTask || submittingRevision) return;
    setSubmittingRevision(true);
    try {
      const res = await authFetch(`/api/tasks/${activeRevisionCardTask.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating: revisionRating,
          anchorOption,
          actualDate: toLocalDateStr(),
        }),
      });
      if (res.ok) {
        setActiveRevisionCardTask(null);
        setRevisionModalMode("note");
        await fetchData();
      }
    } catch (err) {
      console.error("Error completing review from card:", err);
    } finally {
      setSubmittingRevision(false);
    }
  };

  // Delete ONLY a single scheduled review task (preserves the Note in Library & other tasks)
  const handleDeleteSingleTask = (taskId: number) => {
    const msg =
      lang === "zh-Hant"
        ? "確定只刪除此筆複習排程嗎？（筆記庫原檔與其他排程皆會保留）"
        : "Remove only this scheduled review task? (The Library note and other scheduled tasks will be preserved.)";
    setConfirmState({
      title: lang === "zh-Hant" ? "刪除單筆排程" : "Delete Scheduled Task",
      message: msg,
      confirmLabel: lang === "zh-Hant" ? "刪除排程" : "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          const res = await authFetch(`/api/tasks/${taskId}`, { method: "DELETE" });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            showToast(errData.detail || `Failed to delete task (${res.status})`, "error");
            return;
          }
          setActiveRevisionCardTask(null);
          setRevisionModalMode("note");
          await fetchData();
        } catch (err) {
          console.error("Error deleting single task:", err);
          showToast(err instanceof Error ? err.message : String(err), "error");
        }
      },
    });
  };

  // Delete note and all its tasks
  const handleDeleteNote = (id: number) => {
    setConfirmState({
      title: lang === "zh-Hant" ? "永久刪除筆記與排程" : "Delete Note & Schedule",
      message:
        lang === "zh-Hant"
          ? "確定要永久刪除此筆記主題，以及其在行事曆上所有的複習計畫與歷史作答紀錄嗎？此操作無法復原。"
          : "Permanently delete this note topic along with all of its scheduled tasks and attempt history? This cannot be undone.",
      confirmLabel: lang === "zh-Hant" ? "永久刪除" : "Delete Permanently",
      destructive: true,
      onConfirm: async () => {
        try {
          const res = await authFetch(`/api/notes/${id}`, { method: "DELETE" });
          if (res.ok) {
            setActiveRevisionCardTask(null);
            await fetchData();
          }
        } catch (err) {
          console.error("Error deleting note:", err);
        }
      },
    });
  };

  // Clear completed tasks from calendar DB (completions are preserved in study_completions ledger)
  const handleClearCompleted = async () => {
    try {
      const res = await authFetch("/api/tasks/clear-completed", {
        method: "POST"
      });
      if (res.ok) {
        showToast(
          lang === "zh-Hant"
            ? "已清除所有已完成任務；統計數據與每日學習紀錄已永久保留。"
            : "Cleared completed tasks. Statistics and Daily Study Mode history are permanently preserved.",
        );
        await fetchData();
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
    const startIdx = firstDay.getDay(); // 0 (Sun) - 6 (Sat)
    
    const days = [];
    // Previous month padding days
    const prevMonthLast = new Date(year, month, 0).getDate();
    for (let i = startIdx - 1; i >= 0; i--) {
      days.push({
        date: new Date(year, month - 1, prevMonthLast - i),
        isCurrentMonth: false,
      });
    }
    // Current month days
    const currentMonthLast = new Date(year, month + 1, 0).getDate();
    for (let i = 1; i <= currentMonthLast; i++) {
      days.push({
        date: new Date(year, month, i),
        isCurrentMonth: true,
      });
    }
    // Next month padding days (only pad to complete the final week row, no extra blank-month row)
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

  // Map events to selected date (uncompleted ALWAYS above completed)
  const selectedDateTasks = useMemo(() => {
    return tasks
      .filter((t) => t.scheduled_date === selectedDateStr && !(hideCompleted && t.is_completed))
      .sort((a, b) => Number(a.is_completed) - Number(b.is_completed) || a.id - b.id);
  }, [tasks, selectedDateStr, hideCompleted]);

  // Aggregate points completed vs scheduled for today (New & Practice progress bar)
  const todayPoints = useMemo(() => {
    const todayStr = toLocalDateStr();
    const todayTasksList = tasks.filter(t => t.scheduled_date === todayStr);
    
    let scheduled = 0;
    let completed = 0;

    todayTasksList.forEach(t => {
      if (t.type === "new") {
        scheduled += 1.0;
        if (t.is_completed) completed += 1.0;
      } else if (t.type === "practice") {
        scheduled += 0.5;
        if (t.is_completed) completed += 0.5;
      }
    });

    return { scheduled, completed, percent: scheduled > 0 ? Math.round((completed / 5.0) * 100) : 0 };
  }, [tasks]);

  return (
    <div className="min-h-screen md:h-screen md:overflow-hidden bg-[#fafafa] text-[#111827] flex flex-col md:flex-row font-sans" id="applet-root">
      
      {/* LEFT SIDEBAR PANEL */}
      <aside className="w-full md:w-72 md:h-screen md:sticky md:top-0 z-50 bg-[#0e0f11] text-[#d4d4d8] flex flex-col shrink-0 border-r border-zinc-800/80" id="app-sidebar">
        {/* Brand header */}
        <div className="px-6 py-7 border-b border-zinc-800/80 flex items-center justify-between gap-2">
          <button
            onClick={() => setActiveTab("cover")}
            className="text-left group cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <img
                src="/favicon.svg"
                alt=""
                width={26}
                height={26}
                className="rounded-md ring-1 ring-white/20 shrink-0"
              />
              <h1 className="text-2xl font-bold text-white tracking-tight font-display group-hover:opacity-80 transition-opacity">
                Mentorion
              </h1>
            </div>
            <span className="text-xs text-zinc-400 tracking-wide block mt-1.5">
              {t.subtitle}
            </span>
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
        <nav className="p-4 flex-1 space-y-1.5 overflow-y-auto">
          <button
            onClick={() => setActiveTab("cover")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left cursor-pointer ${
              activeTab === "cover"
                ? "bg-white text-zinc-950"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100"
            }`}
          >
            <Sparkles size={18} strokeWidth={1.75} />
            <span>{t.navOverview}</span>
          </button>

          <button
            onClick={() => setActiveTab("reading")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left cursor-pointer ${
              activeTab === "reading"
                ? "bg-white text-zinc-950"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100"
            }`}
          >
            <BookOpen size={18} strokeWidth={1.75} />
            <span>{t.navReading}</span>
          </button>

          <button
            onClick={() => {
              setActiveTab("calendar");
              setSelectedDateStr(toLocalDateStr());
            }}
            className={`w-full flex items-center justify-between px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left cursor-pointer ${
              activeTab === "calendar"
                ? "bg-white text-zinc-950"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100"
            }`}
          >
            <div className="flex items-center gap-3.5">
              <CalendarIcon size={18} strokeWidth={1.75} />
              <span>{t.navCalendar}</span>
            </div>
            {tasks.filter(t => !t.is_completed).length > 0 && (
              <span className={`text-xs font-mono ${activeTab === "calendar" ? "text-zinc-600" : "text-zinc-400"}`}>
                {tasks.filter(t => !t.is_completed).length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("interleaved")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left cursor-pointer ${
              activeTab === "interleaved"
                ? "bg-white text-zinc-950"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100"
            }`}
          >
            <Shuffle size={18} strokeWidth={1.75} />
            <span>{t.navInterleaved}</span>
          </button>

          <button
            onClick={() => setActiveTab("add_task")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left cursor-pointer ${
              activeTab === "add_task"
                ? "bg-white text-zinc-950"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100"
            }`}
          >
            <PlusCircle size={18} strokeWidth={1.75} />
            <span>{t.navNewTask}</span>
          </button>

          <button
            onClick={() => setActiveTab("stats")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left cursor-pointer ${
              activeTab === "stats"
                ? "bg-white text-zinc-950"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100"
            }`}
          >
            <BarChart3 size={18} strokeWidth={1.75} />
            <span>{t.navStats}</span>
          </button>

          <button
            onClick={() => setActiveTab("schema")}
            className={`w-full flex items-center gap-3.5 px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left cursor-pointer ${
              activeTab === "schema"
                ? "bg-white text-zinc-950"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100"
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
              className={`w-full flex items-center justify-between gap-3 px-4 py-3 text-[15px] font-medium rounded-xl transition-colors text-left ${
                !llmAvailable
                  ? "text-zinc-500 bg-white/[0.02] cursor-not-allowed opacity-70"
                  : activeTab === "coach"
                    ? "bg-white text-zinc-950 cursor-pointer"
                    : "text-zinc-400 hover:bg-white/6 hover:text-zinc-100 cursor-pointer"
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

          {/* Dual-Track Daily Target widget */}
          <div className="px-4 py-4 rounded-xl bg-zinc-900/75 border border-zinc-800/80 text-[13px] space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-zinc-300">
                <span className="font-medium">
                  {lang === "zh-Hant" ? "新學與練習" : "New & Practice"}
                </span>
                <span className="font-mono text-white font-semibold">{todayPoints.completed} / 5.0</span>
              </div>
              <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-300"
                  style={{ width: `${Math.min(100, (todayPoints.completed / 5.0) * 100)}%` }}
                />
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

                <div className="pt-2.5 space-y-1.5 border-t border-zinc-800/80 font-mono text-xs text-zinc-400">
                  <div className="flex justify-between items-center gap-2">
                    <span>{t.deficit}</span>
                    {dailyMode && dailyMode.phase !== "off" ? (
                      <span className={dailyMode.debt > 0 ? "text-white font-semibold" : "text-zinc-200"}>
                        {dailyMode.debt}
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

          <div className="mt-3">
            <DailyModeSidebarCard
              status={dailyMode}
              lang={lang}
              onOpenSettings={() => setDailyModeOpen(true)}
            />
          </div>
        </nav>

        {/* Sidebar Footer Google Calendar status */}
        <div className="p-5 border-t border-zinc-800/80 flex flex-col space-y-3">
          <div className="flex items-center justify-between text-[13px] text-zinc-400">
            <span>Google Calendar</span>
            <span className={googleAccessToken ? "text-white font-medium" : "text-zinc-500"}>
              {googleAccessToken ? t.gcalConnected : t.gcalOff}
            </span>
          </div>
          <button
            onClick={googleAccessToken ? () => setActiveTab("sync") : handleConnectGoogle}
            className="w-full py-2.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700/80 text-[13px] font-medium rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <FolderSync size={15} />
            <span>{googleAccessToken ? t.syncConsole : t.connectCalendar}</span>
          </button>
        </div>
      </aside>

      {/* RIGHT MAIN WORKSPACE */}
      <main className="flex-1 flex flex-col min-w-0 md:h-screen md:overflow-hidden" id="app-workspace">
        {/* Dynamic Inner Tab container */}
        <div className="p-8 md:p-12 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-96 text-zinc-400">
              <Loader2 size={24} className="animate-spin mb-3" />
              <p className="text-xs tracking-wide">Loading Mentorion...</p>
            </div>
          ) : (
            <div>
              <DailyModeBanner status={dailyMode} lang={lang} onScheduleOn={scheduleNewTaskOn} />

              {/* --- VIEW 1: COVER / OVERVIEW (Nexus-Parity Full-Viewport Hero -> Stats -> Workspace) --- */}
              {activeTab === "cover" && (
                <div className="max-w-5xl mx-auto space-y-20 pb-20" id="view-cover">
                  {/* 00 · Full-Viewport Minimal Hero Cover */}
                  <section className="min-h-[78vh] flex flex-col items-center justify-center text-center relative border-b border-zinc-200">
                    <div className="text-[11px] font-mono uppercase tracking-[0.26em] text-zinc-400">
                      {t.heroKicker}
                    </div>
                    <h2 className="text-6xl md:text-7xl font-bold font-display tracking-tight text-zinc-950 mt-5">
                      Mentorion
                    </h2>
                    <p className="text-lg md:text-xl text-zinc-500 max-w-xl mt-5 leading-relaxed">
                      {t.heroDesc}
                    </p>
                    <div className="mt-8 flex items-center gap-4 text-xs font-mono text-zinc-400">
                      <span>{notes.length} {lang === "zh-Hant" ? "篇筆記" : "notes"}</span>
                      <span>·</span>
                      <span>{tasks.filter((tk) => !tk.is_completed).length} {lang === "zh-Hant" ? "項待複習" : "pending"}</span>
                    </div>
                    <div className="absolute bottom-8 text-zinc-300 text-xs font-mono tracking-widest uppercase">
                      ↓
                    </div>
                  </section>

                  {/* 01 · STATISTICS */}
                  <section className="space-y-6">
                    <div className="text-xs font-mono uppercase tracking-[0.2em] text-zinc-400">
                      01 · {lang === "zh-Hant" ? "數據統計" : "STATISTICS"}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-1.5">
                        <span className="text-xs text-zinc-500 font-medium block">
                          {lang === "zh-Hant" ? "筆記庫收錄" : "Library Notes"}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {notes.length}
                        </p>
                        <span className="text-xs text-zinc-400 block">
                          {lang === "zh-Hant" ? "可閱讀與出題的筆記" : "Indexed study notes"}
                        </span>
                      </div>

                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-1.5">
                        <span className="text-xs text-zinc-500 font-medium block">
                          {t.metricNew}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {stats?.totalCompletedNew || 0}
                        </p>
                        <span className="text-xs text-zinc-400 block">{t.metricNewSub}</span>
                      </div>

                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-1.5">
                        <span className="text-xs text-zinc-500 font-medium block">
                          {t.metricRev}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {stats?.totalCompletedRevision || 0}
                        </p>
                        <span className="text-xs text-zinc-400 block">{t.metricRevSub}</span>
                      </div>

                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-1.5">
                        <span className="text-xs text-zinc-500 font-medium block">
                          {t.metricDeficit}
                        </span>
                        {dailyMode && dailyMode.phase !== "off" ? (
                          <>
                            <p className="text-4xl font-semibold font-mono text-zinc-950">
                              {dailyMode.debt}
                            </p>
                            <span className="text-xs text-zinc-400 block">{t.metricDeficitSub}</span>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDailyModeOpen(true)}
                            className="block pt-2 text-sm font-semibold text-zinc-950 underline underline-offset-4 cursor-pointer text-left"
                          >
                            {t.dailyModeOffHint}
                          </button>
                        )}
                      </div>
                    </div>

                    {stats && stats.overdueCount > 0 && (
                      <div className="bg-zinc-100 border border-zinc-300 rounded-2xl px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-3 text-sm text-zinc-800">
                          <AlertTriangle size={18} className="text-zinc-900 shrink-0" />
                          <span>
                            {lang === "zh-Hant"
                              ? `目前有 ${stats.overdueCount} 項逾期複習任務尚未完成。`
                              : `${stats.overdueCount} scheduled review tasks are overdue.`}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab("calendar")}
                          className="text-xs font-semibold text-zinc-950 underline underline-offset-4 cursor-pointer"
                        >
                          {lang === "zh-Hant" ? "前往複習月曆 →" : "Open Calendar →"}
                        </button>
                      </div>
                    )}
                  </section>

                  {/* 02 · WORKSPACE OPTIONS */}
                  <section className="space-y-6">
                    <div className="text-xs font-mono uppercase tracking-[0.2em] text-zinc-400">
                      02 · {lang === "zh-Hant" ? "工作區" : "WORKSPACE"}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      <button
                        type="button"
                        onClick={() => setActiveTab("reading")}
                        className="text-left p-6 rounded-2xl bg-white border border-zinc-200 hover:border-zinc-950 transition-colors cursor-pointer space-y-4 group"
                      >
                        <div className="w-10 h-10 rounded-xl bg-zinc-100 group-hover:bg-zinc-950 group-hover:text-white text-zinc-900 flex items-center justify-center transition-colors">
                          <BookOpen size={19} strokeWidth={1.75} />
                        </div>
                        <div className="space-y-1">
                          <div className="text-base font-semibold text-zinc-950">{t.navReading}</div>
                          <div className="text-xs text-zinc-500">
                            {lang === "zh-Hant" ? "瀏覽筆記清單與主動回憶測驗" : "Browse notes & run active recall"}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTab("calendar")}
                        className="text-left p-6 rounded-2xl bg-white border border-zinc-200 hover:border-zinc-950 transition-colors cursor-pointer space-y-4 group"
                      >
                        <div className="w-10 h-10 rounded-xl bg-zinc-100 group-hover:bg-zinc-950 group-hover:text-white text-zinc-900 flex items-center justify-center transition-colors">
                          <CalendarIcon size={19} strokeWidth={1.75} />
                        </div>
                        <div className="space-y-1">
                          <div className="text-base font-semibold text-zinc-950">{t.navCalendar}</div>
                          <div className="text-xs text-zinc-500">
                            {lang === "zh-Hant" ? "檢視每日排程與 SM-2 複習節奏" : "Daily schedule & SM-2 cadence"}
                          </div>
                        </div>
                      </button>

                      <div className="relative group">
                        <button
                          type="button"
                          disabled={!llmAvailable}
                          onClick={() => {
                            if (llmAvailable) setActiveTab("coach");
                          }}
                          className={`w-full h-full text-left p-6 rounded-2xl border transition-colors space-y-4 ${
                            !llmAvailable
                              ? "bg-zinc-50 border-zinc-200 opacity-65 cursor-not-allowed"
                              : "bg-white border-zinc-200 hover:border-zinc-950 cursor-pointer"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${
                                !llmAvailable
                                  ? "bg-zinc-200/70 text-zinc-500"
                                  : "bg-zinc-100 group-hover:bg-zinc-950 group-hover:text-white text-zinc-900"
                              }`}
                            >
                              <Sparkles size={19} strokeWidth={1.75} />
                            </div>
                            {!llmAvailable && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-200/80 text-[11px] font-medium text-zinc-600">
                                <Lock size={11} />
                                <span>{lang === "zh-Hant" ? "已鎖定" : "Locked"}</span>
                              </span>
                            )}
                          </div>
                          <div className="space-y-1">
                            <div className="text-base font-semibold text-zinc-950">
                              {lang === "zh-Hant" ? "AI 導師" : "AI Mentor"}
                            </div>
                            <div className="text-xs text-zinc-500">
                              {lang === "zh-Hant"
                                ? "資源探索、跨來源出題、智慧重排與題庫治理"
                                : "Resource research, rescheduler, diagnosis & Bloom audit"}
                            </div>
                          </div>
                        </button>
                        {!llmAvailable && (
                          <div
                            role="tooltip"
                            className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 w-max max-w-xs rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 shadow-xl text-left"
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

                      <button
                        type="button"
                        onClick={() => setActiveTab("schema")}
                        className="text-left p-6 rounded-2xl bg-white border border-zinc-200 hover:border-zinc-950 transition-colors cursor-pointer space-y-4 group"
                      >
                        <div className="w-10 h-10 rounded-xl bg-zinc-100 group-hover:bg-zinc-950 group-hover:text-white text-zinc-900 flex items-center justify-center transition-colors">
                          <Database size={19} strokeWidth={1.75} />
                        </div>
                        <div className="space-y-1">
                          <div className="text-base font-semibold text-zinc-950">{t.navSchema}</div>
                          <div className="text-xs text-zinc-500">
                            {lang === "zh-Hant" ? "從單檔或資料夾匯入與路徑檢查" : "Import files/folders & path checks"}
                          </div>
                        </div>
                      </button>
                    </div>
                  </section>
                </div>
              )}

              {/* --- VIEW 2: CALENDAR --- */}
              {activeTab === "calendar" && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-left" id="view-calendar">
                  
                  {/* Left Column Calendar Grid */}
                  <div className="lg:col-span-2 bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-6">
                    {/* Header Controls */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        <div className="p-2.5 bg-blue-50 text-blue-600 border border-blue-100 rounded-xl">
                          <CalendarIcon size={20} className="animate-pulse" />
                        </div>
                        <div>
                          <h3 className="font-bold text-slate-800 text-sm font-display">
                            {currentCalendarDate.toLocaleString("zh-TW", { year: "numeric", month: "long" })}
                          </h3>
                          <span className="text-[9px] text-slate-400 font-bold uppercase tracking-wider block">
                            Interactive Review Schedule
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center space-x-1.5">
                        <button
                          onClick={() => {
                            const newDate = new Date(currentCalendarDate);
                            newDate.setMonth(newDate.getMonth() - 1);
                            setCurrentCalendarDate(newDate);
                          }}
                          className="p-1.5 border border-slate-200 hover:bg-slate-50 rounded-lg transition-all text-slate-500"
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <button
                          onClick={() => {
                            const today = new Date();
                            setCurrentCalendarDate(today);
                            setSelectedDateStr(toLocalDateStr(today));
                          }}
                          className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-bold transition-all text-slate-600"
                        >
                          今天
                        </button>
                        <button
                          onClick={() => {
                            const newDate = new Date(currentCalendarDate);
                            newDate.setMonth(newDate.getMonth() + 1);
                            setCurrentCalendarDate(newDate);
                          }}
                          className="p-1.5 border border-slate-200 hover:bg-slate-50 rounded-lg transition-all text-slate-500"
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    </div>

                    {/* Weekday labels */}
                    <div className="grid grid-cols-7 gap-2 text-center font-semibold text-sm text-zinc-500">
                      {["日", "一", "二", "三", "四", "五", "六"].map((day, idx) => (
                        <div key={idx} className={idx === 0 || idx === 6 ? "text-zinc-900" : ""}>
                          {day}
                        </div>
                      ))}
                    </div>

                    {/* Calendar Day cells */}
                    <div className="grid grid-cols-7 gap-2.5">
                      {monthDays.map(({ date, isCurrentMonth }, idx) => {
                        const dateStr = toLocalDateStr(date);
                        const dateTasks = tasks
                          .filter(t => t.scheduled_date === dateStr)
                          .sort((a, b) => Number(a.is_completed) - Number(b.is_completed) || a.id - b.id);
                        const isSelected = selectedDateStr === dateStr;
                        const isToday = dateStr === toLocalDateStr();
                        
                        // Check Daily Target achieved
                        let dayPointsVal = 0;
                        dateTasks.forEach(t => {
                          if (t.is_completed) {
                            if (t.type === "new") dayPointsVal += 1.0;
                            else if (t.type === "practice") dayPointsVal += 0.5;
                          }
                        });

                        const goalMet = dayPointsVal >= 5.0;
                        // Points above use every task; the cell list honours "hide completed"
                        const visibleDayTasks = hideCompleted ? dateTasks.filter((t) => !t.is_completed) : dateTasks;
                        const hasTasks = visibleDayTasks.length > 0;

                        return (
                          <button
                            key={idx}
                            onClick={() => setSelectedDateStr(dateStr)}
                            className={`min-h-[96px] min-w-0 w-full overflow-hidden p-2.5 rounded-2xl border flex flex-col justify-between items-stretch text-left transition-all cursor-pointer ${
                              isSelected
                                ? "border-zinc-950 bg-zinc-50 ring-1 ring-zinc-950"
                                : "border-zinc-200/80 hover:border-zinc-400 hover:bg-zinc-50"
                            } ${isCurrentMonth ? "bg-white text-zinc-900" : "bg-zinc-50/70 text-zinc-300"}`}
                          >
                            <div className="flex justify-between items-center w-full min-w-0">
                              <span className={`text-sm font-semibold px-2 py-0.5 rounded-full font-mono ${
                                isToday 
                                  ? "bg-zinc-950 text-white" 
                                  : isSelected 
                                  ? "text-zinc-950 font-bold" 
                                  : "text-zinc-700"
                              }`}>
                                {date.getDate()}
                              </span>
                              
                              {/* Goal achievement indicators */}
                              {hasTasks && (
                                <span className={`w-2 h-2 rounded-full shrink-0 ${goalMet ? "bg-zinc-950" : "bg-zinc-400"}`}></span>
                              )}
                            </div>

                            {/* Cell task brief summary indicators */}
                            <div className="mt-1.5 w-full min-w-0 space-y-1 text-xs font-medium">
                              {visibleDayTasks.slice(0, 2).map((t, tid) => (
                                <div 
                                  key={tid} 
                                  className={`w-full min-w-0 px-1.5 py-0.5 rounded truncate border ${
                                    t.is_completed
                                      ? "bg-zinc-100 text-zinc-400 border-zinc-200 line-through"
                                      : "bg-zinc-100 text-zinc-900 border-zinc-200"
                                  }`}
                                >
                                  {t.note_title}
                                </div>
                              ))}
                              {visibleDayTasks.length > 2 && (
                                <div className="text-[11px] text-zinc-400 text-center font-medium">
                                  + {visibleDayTasks.length - 2}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right Column: Daily Schedule Details & Complete checklist */}
                  <div className="space-y-6">
                    <div className="bg-white rounded-2xl border border-zinc-200 p-7 space-y-5">
                      <div className="flex flex-wrap justify-between items-center gap-3 border-b border-zinc-200 pb-4">
                        <div className="min-w-[9rem]">
                          <h4 className="font-bold text-zinc-950 text-base">
                            {selectedDateStr} 排程任務
                          </h4>
                          <span className="text-xs text-zinc-500">
                            該日共有 {selectedDateTasks.length} 個排定項目
                          </span>
                        </div>
                        
                        <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={toggleHideCompleted}
                          aria-pressed={hideCompleted}
                          title={lang === "zh-Hant" ? "只隱藏顯示，不刪除任何資料" : "Display only; nothing is deleted"}
                          className={`px-2.5 py-1 border text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                            hideCompleted
                              ? "bg-zinc-950 text-white border-zinc-950"
                              : "bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 border-zinc-200"
                          }`}
                        >
                          {hideCompleted
                            ? lang === "zh-Hant" ? "顯示已完成" : "Show completed"
                            : lang === "zh-Hant" ? "隱藏已完成" : "Hide completed"}
                        </button>
                        <button
                          onClick={handleClearCompleted}
                          className="px-2.5 py-1 bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 border border-zinc-200 text-[11px] font-medium rounded-md transition-colors cursor-pointer shrink-0"
                        >
                          清除已完成
                        </button>
                        </div>
                      </div>

                      {/* Daily schedule items list */}
                      <div className="space-y-3 max-h-[420px] overflow-y-auto">
                        {selectedDateTasks.length > 0 ? (
                          selectedDateTasks.map((t) => (
                            <div 
                              key={t.id} 
                              className={`p-4 rounded-xl border transition-all flex flex-col justify-between overflow-hidden ${
                                t.is_completed 
                                  ? "bg-zinc-50 border-zinc-200/70" 
                                  : "bg-white border-zinc-200 hover:border-zinc-400"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2.5">
                                <div 
                                  onClick={() => {
                                    setRevisionCardInitialMode("note");
                                    setActiveRevisionCardTask(t);
                                  }}
                                  className="space-y-1.5 flex-1 min-w-0 cursor-pointer"
                                >
                                  <div className="flex items-center space-x-2 flex-wrap">
                                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-zinc-100 text-zinc-800">
                                      {t.type === "new" ? "New" : t.type === "practice" ? "Practice" : `Revision #${t.revision_number}`}
                                    </span>
                                    <span className="text-xs text-zinc-500 font-medium">
                                      {t.note_category}
                                    </span>
                                  </div>
                                  <h5 className={`font-semibold text-zinc-950 text-sm truncate ${t.is_completed ? "line-through text-zinc-400" : ""}`}>
                                    {t.note_title}
                                  </h5>
                                  <div className="flex items-center space-x-1.5 text-xs text-zinc-400">
                                    <Clock size={12} />
                                    <span>{t.time_start ? `${t.time_start} - ${t.time_end}` : "All Day"}</span>
                                  </div>
                                </div>

                                {/* Check complete action */}
                                {t.is_completed ? (
                                  <button
                                    type="button"
                                    onClick={() => handleUncompleteTask(t.id)}
                                    className="p-1.5 shrink-0 text-white bg-zinc-950 rounded-lg hover:bg-zinc-700 transition-colors cursor-pointer"
                                    title="取消完成"
                                  >
                                    <Check size={14} />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleCompleteTask(t)}
                                    className="p-1.5 shrink-0 text-zinc-400 hover:text-zinc-950 bg-white hover:bg-zinc-100 border border-zinc-200 hover:border-zinc-900 rounded-lg transition-colors cursor-pointer"
                                    title="標記完成"
                                  >
                                    <Check size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))
                        ) : (
                          <div className="text-center py-8 text-slate-400 text-xs space-y-2">
                            <CalendarDays size={32} className="mx-auto opacity-40 text-slate-400" />
                            <p>今日無排定學習或複習任務</p>
                            <button
                              onClick={() => setActiveTab("add_task")}
                              className="text-zinc-900 font-semibold hover:underline cursor-pointer"
                            >
                              + 新增今日任務
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* --- VIEW 3: ADD TASK (Library Notes + Question Ownership Check) --- */}
              {activeTab === "add_task" && (
                <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-zinc-200 p-9 text-left space-y-7" id="view-add-task">
                  <div className="flex items-center gap-4 border-b border-zinc-200 pb-5">
                    <div className="p-3 bg-zinc-100 text-zinc-900 rounded-xl">
                      <PlusCircle size={22} />
                    </div>
                    <div>
                      <h3 className="font-bold text-zinc-950 text-xl font-display">
                        {lang === "zh-Hant" ? "從筆記庫排定複習計畫" : "Schedule Review from Library"}
                      </h3>
                      <p className="text-xs text-zinc-400 uppercase font-mono tracking-wider mt-0.5">
                        Schedule Study Trajectory
                      </p>
                    </div>
                  </div>

                  {notes.length === 0 ? (
                    <div className="py-10 text-center space-y-4">
                      <p className="text-sm text-zinc-500">
                        {lang === "zh-Hant"
                          ? "筆記庫中尚未有筆記。請先從「匯入筆記」匯入，或在「筆記庫」中建立筆記。"
                          : "Your Library is empty. Import notes or create one in Library first."}
                      </p>
                      <div className="flex justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => setActiveTab("schema")}
                          className="px-5 py-2.5 rounded-xl bg-zinc-950 text-white text-sm font-medium cursor-pointer"
                        >
                          {t.navSchema}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab("reading")}
                          className="px-5 py-2.5 rounded-xl border border-zinc-200 bg-white text-zinc-800 text-sm font-medium cursor-pointer"
                        >
                          {t.navReading}
                        </button>
                      </div>
                    </div>
                  ) : (() => {
                    const targetNote =
                      notes.find((n) => String(n.id) === selectedLibraryNoteId) ?? notes[0];

                    const handleGenerateQuestionsForNote = async () => {
                      if (!targetNote) return;
                      setGeneratingForTask(true);
                      setTaskQuestionMsg(null);
                      try {
                        const res = await authFetch("/api/quiz/generate", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            note_id: targetNote.id,
                            title: targetNote.title,
                            content: targetNote.content,
                            count: 3,
                            question_types: ["mcq", "short_answer", "short_essay"],
                          }),
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.detail || "Failed to generate questions");
                        const count = (data.questions || []).length;
                        setSelectedNoteQuestionCount((prev) => (prev ?? 0) + count);
                        setTaskQuestionMsg(
                          lang === "zh-Hant"
                            ? `已透過 LLM 新增 ${count} 題至集中題庫`
                            : `Generated ${count} new question(s) into question bank`,
                        );
                      } catch (err) {
                        setTaskQuestionMsg(err instanceof Error ? err.message : String(err));
                      } finally {
                        setGeneratingForTask(false);
                      }
                    };

                    const activeRevisionForNote = tasks.find(
                      (tk) =>
                        tk.note_id === targetNote.id &&
                        !tk.is_completed &&
                        !tk.is_archived &&
                        tk.type !== "practice",
                    );
                    const blockedBySingleRevision =
                      newTaskType === "new" && Boolean(activeRevisionForNote);

                    return (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!targetNote || blockedBySingleRevision) return;
                          setIsSubmittingTask(true);
                          setTaskQuestionMsg(null);
                          try {
                            const res = await authFetch("/api/tasks/from-note", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                note_id: targetNote.id,
                                type: newTaskType,
                                pattern: newTaskPattern,
                                first_date: newTaskFirstDate,
                                time_start: newTaskIsAllDay ? null : newTaskStartTime,
                                time_end: newTaskIsAllDay ? null : newTaskEndTime,
                              }),
                            });
                            if (res.ok) {
                              await fetchData();
                              setActiveTab("calendar");
                              setSelectedDateStr(newTaskFirstDate);
                            } else {
                              const errData = await res.json().catch(() => ({}));
                              setTaskQuestionMsg(
                                errData.detail || `Scheduling failed (${res.status})`,
                              );
                            }
                          } finally {
                            setIsSubmittingTask(false);
                          }
                        }}
                        className="space-y-6 text-sm"
                      >
                        {/* Library Note Selector */}
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                            {lang === "zh-Hant" ? "選擇筆記庫中的筆記" : "Select Note from Library"}
                          </label>
                          <CustomSelect
                            value={String(targetNote.id)}
                            onChange={setSelectedLibraryNoteId}
                            options={notes.map((n) => ({
                              value: String(n.id),
                              label: `${n.title} · ${n.category}`,
                            }))}
                          />
                        </div>

                        {blockedBySingleRevision && activeRevisionForNote && (
                          <div className="rounded-xl border border-zinc-900 bg-zinc-50 px-4 py-3 text-xs text-zinc-800">
                            {lang === "zh-Hant"
                              ? `此筆記目前已有待辦複習排程（${activeRevisionForNote.scheduled_date}）。每篇筆記最多同時存在一筆待辦 Revision；若要額外練習，請將 Task Type 切換為 Practice。`
                              : `This note already has an active Revision scheduled for ${activeRevisionForNote.scheduled_date}. Only one active Revision is allowed per note; switch Task Type to Practice for extra sessions.`}
                          </div>
                        )}

                        {/* Question Bank Ownership Check */}
                        <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                              {lang === "zh-Hant" ? "題庫狀態（SQLite + questions.json）" : "Question Bank Status"}
                            </div>
                            <div className="text-sm font-medium text-zinc-900">
                              {checkingQuestions
                                ? lang === "zh-Hant"
                                  ? "檢查題庫中..."
                                  : "Checking question bank..."
                                : (selectedNoteQuestionCount ?? 0) > 0
                                  ? lang === "zh-Hant"
                                    ? `此筆記已有 ${selectedNoteQuestionCount} 題可供複習`
                                    : `${selectedNoteQuestionCount} question(s) ready for review`
                                  : lang === "zh-Hant"
                                    ? "此筆記尚無對應題目，可直接由 LLM 生成"
                                    : "No questions owned by this note yet — generate now"}
                            </div>
                            {taskQuestionMsg && (
                              <div className="text-xs text-zinc-600">{taskQuestionMsg}</div>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={generatingForTask}
                            onClick={() => void handleGenerateQuestionsForNote()}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer shrink-0"
                          >
                            {generatingForTask ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Sparkles size={13} />
                            )}
                            <span>
                              {(selectedNoteQuestionCount ?? 0) > 0
                                ? lang === "zh-Hant"
                                  ? "再生成新題目 (LLM)"
                                  : "Generate More (LLM)"
                                : lang === "zh-Hant"
                                  ? "立即建立題目 (LLM)"
                                  : "Create Questions (LLM)"}
                            </span>
                          </button>
                        </div>

                        {/* Task Type & Pattern */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                          <div className="space-y-2">
                            <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">Task Type</label>
                            <CustomSelect
                              value={newTaskType}
                              onChange={(val) => setNewTaskType(val as "new" | "practice")}
                              options={[
                                { value: "new", label: "New (Spaced Repetition)" },
                                { value: "practice", label: "Practice (Single Session)" },
                              ]}
                            />
                          </div>

                          <div className="space-y-2">
                            <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">Pattern</label>
                            <CustomSelect
                              value={newTaskPattern}
                              disabled={newTaskType === "practice"}
                              onChange={(val) => setNewTaskPattern(val as "A" | "B" | "C")}
                              options={[
                                { value: "A", label: "Pattern A · 2ⁿ days (1, 2, 4, 8…)" },
                                { value: "B", label: "Pattern B · 3ⁿ days (1, 3, 9, 27…)" },
                                { value: "C", label: "Pattern C · SM-2 Adaptive" },
                              ]}
                            />
                          </div>
                        </div>

                        {/* Date and Time selectors */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
                          <div className="space-y-2">
                            <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                              {lang === "zh-Hant" ? "開始複習日期" : "Start Date"}
                            </label>
                            <input
                              type="date"
                              value={newTaskFirstDate}
                              onChange={(e) => setNewTaskFirstDate(e.target.value)}
                              className="w-full px-4 py-3 border border-zinc-200 rounded-xl bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-[15px]"
                            />
                          </div>

                          <div className="space-y-2 flex flex-col justify-end">
                            <label className="flex items-center gap-2.5 pb-2.5 text-sm font-medium text-zinc-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={newTaskIsAllDay}
                                onChange={(e) => setNewTaskIsAllDay(e.target.checked)}
                                className="w-4 h-4 accent-zinc-950 rounded"
                              />
                              <span>{lang === "zh-Hant" ? "全天日程" : "All Day"}</span>
                            </label>

                            {!newTaskIsAllDay && (
                              <div className="flex items-center space-x-2">
                                <input
                                  type="time"
                                  value={newTaskStartTime}
                                  onChange={(e) => setNewTaskStartTime(e.target.value)}
                                  className="w-1/2 px-3 py-2.5 border border-zinc-200 rounded-xl text-sm bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none"
                                />
                                <span className="text-zinc-400">–</span>
                                <input
                                  type="time"
                                  value={newTaskEndTime}
                                  onChange={(e) => setNewTaskEndTime(e.target.value)}
                                  className="w-1/2 px-3 py-2.5 border border-zinc-200 rounded-xl text-sm bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none"
                                />
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Submitting Buttons */}
                        <div className="flex gap-3.5 pt-4">
                          <button
                            type="button"
                            onClick={() => setActiveTab("calendar")}
                            className="w-1/2 py-3 bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 font-medium text-sm rounded-xl transition-colors cursor-pointer"
                          >
                            {lang === "zh-Hant" ? "取消" : "Cancel"}
                          </button>
                          <button
                            type="submit"
                            disabled={isSubmittingTask || blockedBySingleRevision}
                            className="w-1/2 py-3 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium text-sm rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                          >
                            {isSubmittingTask && <Loader2 size={14} className="animate-spin" />}
                            <span>{lang === "zh-Hant" ? "啟動複習計畫" : "Schedule Review"}</span>
                          </button>
                        </div>
                      </form>
                    );
                  })()}
                </div>
              )}

              {/* --- VIEW 4: STATISTICS & DAILY CHART --- */}
              {activeTab === "stats" && (() => {
                const displayStats = selectedStatsGenres.length > 0 ? (filteredStats ?? stats) : stats;
                const CATEGORY_COLORS: Record<string, string> = {
                  English: "#3b82f6", // Blue
                  Math: "#ec4899",    // Pink
                  Coding: "#8b5cf6",  // Purple
                  Biology: "#10b981", // Emerald
                  History: "#f59e0b", // Amber
                  Other: "#64748b",   // Slate
                };
                const DEFAULT_COLOR = "#64748b";

                const CATEGORY_LABELS: Record<string, string> = {
                  English: "English",
                  Math: "數學",
                  Coding: "資訊學科",
                  Biology: "生物學科",
                  History: "歷史學科",
                  Other: "其他",
                };

                const taskData = (displayStats?.categories || [])
                  .map(cat => ({
                    name: CATEGORY_LABELS[cat.category] || cat.category,
                    value: cat.total,
                    color: CATEGORY_COLORS[cat.category] || DEFAULT_COLOR,
                  }))
                  .filter(d => d.value > 0);

                const timeData = (displayStats?.categories || [])
                  .map(cat => ({
                    name: CATEGORY_LABELS[cat.category] || cat.category,
                    value: cat.timeSpentMinutes || 0,
                    color: CATEGORY_COLORS[cat.category] || DEFAULT_COLOR,
                  }))
                  .filter(d => d.value > 0);

                const genreStatsList = displayStats?.genreStats || [];

                return (
                  <div className="max-w-5xl mx-auto space-y-8" id="view-stats">
                    {/* Stats Filter Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3 text-left">
                      <div>
                        <h2 className="text-xl font-bold font-display text-zinc-950">
                          {lang === "zh-Hant" ? "統計數據" : "Statistics"}
                        </h2>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          {lang === "zh-Hant"
                            ? "依領域篩選累積筆記、完成系列與作答表現。"
                            : "Filter notes, completed series, and attempts by genre."}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowGenreBreakdown((v) => !v)}
                          aria-expanded={showGenreBreakdown}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                            showGenreBreakdown
                              ? "bg-zinc-950 border-zinc-950 text-white"
                              : "bg-white border-zinc-200 hover:border-zinc-900 text-zinc-800"
                          }`}
                        >
                          <BarChart3 size={13} />
                          <span>{lang === "zh-Hant" ? "領域分佈" : "Genre Breakdown"}</span>
                        </button>
                        <GenreFilterDropdown
                          availableGenres={stats?.availableGenres || []}
                          selectedGenres={selectedStatsGenres}
                          lang={lang}
                          onChange={setSelectedStatsGenres}
                        />
                      </div>
                    </div>

                    {/* Stats Main Hero Grid (Monochrome, Generous Scale) */}
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-5 text-left">
                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-2">
                        <span className="text-xs text-zinc-500 font-semibold block">
                          {lang === "zh-Hant" ? "總筆記數" : "Total Notes"}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {displayStats?.totalNotes || 0}
                        </p>
                        <span className="text-xs text-zinc-400 block">
                          {lang === "zh-Hant" ? "已收錄筆記" : "Tracked notes"}
                        </span>
                      </div>

                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-2">
                        <span className="text-xs text-zinc-500 font-semibold block">
                          {lang === "zh-Hant" ? "已完成系列" : "Completed Series"}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {displayStats?.completedSeries || 0}
                        </p>
                        <span className="text-xs text-zinc-400 block">
                          {lang === "zh-Hant" ? "已達 365 天門檻" : "Graduated ≥ 365d"}
                        </span>
                      </div>

                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-2">
                        <span className="text-xs text-zinc-500 font-semibold block">
                          {t.metricNew}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {displayStats?.totalCompletedNew || 0}
                        </p>
                        <span className="text-xs text-zinc-400 block">1.0 pt</span>
                      </div>

                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-2">
                        <span className="text-xs text-zinc-500 font-semibold block">
                          {lang === "zh-Hant" ? "練習次數" : "Practice"}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {displayStats?.totalCompletedPractice || 0}
                        </p>
                        <span className="text-xs text-zinc-400 block">0.5 pt</span>
                      </div>

                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-2">
                        <span className="text-xs text-zinc-500 font-semibold block">
                          {t.overdue}
                        </span>
                        <p className="text-4xl font-semibold font-mono text-zinc-950">
                          {displayStats?.overdueCount || 0}
                        </p>
                        <span className="text-xs text-zinc-400 block">
                          {lang === "zh-Hant" ? "待補進度" : "Past due"}
                        </span>
                      </div>
                    </div>

                    {/* Per-Genre Breakdown Table (toggled via Genre Breakdown button) */}
                    {showGenreBreakdown && genreStatsList.length > 0 && (
                      <div className="bg-white rounded-2xl p-6 border border-zinc-200 space-y-4 text-left">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-zinc-500">
                            {lang === "zh-Hant" ? "各領域完整分佈" : "Full Distribution by Genre"}
                          </span>
                          <span className="text-xs font-mono text-zinc-400">
                            {genreStatsList.length} {lang === "zh-Hant" ? "個領域" : "genres"}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead>
                              <tr className="border-b border-zinc-200 text-zinc-400 font-medium">
                                <th className="py-2 pr-4 font-medium">{lang === "zh-Hant" ? "領域" : "Genre"}</th>
                                <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "總筆記" : "Notes"}</th>
                                <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "已完成系列" : "Series"}</th>
                                <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "已學習" : "New"}</th>
                                <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "練習次數" : "Practice"}</th>
                                <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "逾期" : "Overdue"}</th>
                                <th className="py-2 pl-3 font-medium text-right">{lang === "zh-Hant" ? "答題數" : "Questions"}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100">
                              {genreStatsList.map((row) => (
                                <tr key={row.genre} className="hover:bg-zinc-50/80 transition-colors">
                                  <td className="py-2.5 pr-4 font-medium text-zinc-900">{row.genre}</td>
                                  <td className="py-2.5 px-3 text-right font-mono text-zinc-700">
                                    {row.totalNotes}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-zinc-950">
                                    {row.completedSeries}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono text-zinc-700">
                                    {row.completedNew ?? 0}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono text-zinc-700">
                                    {row.completedPractice ?? 0}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono text-zinc-700">
                                    {row.overdueCount ?? 0}
                                  </td>
                                  <td className="py-2.5 pl-3 text-right font-mono text-zinc-700">
                                    {row.questionsAnswered}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Question Completion & 1-5 Star Difficulty Breakdown */}
                    {(() => {
                      const diffMap = displayStats?.questionsByDifficulty || { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
                      const starCounts = [1, 2, 3, 4, 5].map((s) => ({
                        star: s,
                        count: Number(diffMap[String(s)] || 0),
                      }));
                      const maxStarCount = Math.max(1, ...starCounts.map((item) => item.count));

                      return (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-left">
                          <div className="bg-white rounded-2xl p-7 border border-zinc-200 space-y-2 flex flex-col justify-between">
                            <div>
                              <span className="text-xs text-zinc-500 font-semibold block">
                                {lang === "zh-Hant" ? "總完成題目數" : "Questions Answered"}
                              </span>
                              <p className="text-4xl font-semibold font-mono text-zinc-950 mt-2">
                                {displayStats?.totalQuestionsAnswered || 0}
                              </p>
                            </div>
                            <span className="text-xs text-zinc-400 block">
                              {lang === "zh-Hant"
                                ? "累計作答紀錄"
                                : "Total quiz & revision attempts"}
                            </span>
                          </div>

                          <div className="md:col-span-2 bg-white rounded-2xl p-7 border border-zinc-200 space-y-4">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs text-zinc-500 font-semibold">
                                {lang === "zh-Hant"
                                  ? "各難度完成題數"
                                  : "Completed Questions by Difficulty"}
                              </span>
                              <span className="text-xs font-mono text-zinc-400">
                                {starCounts.reduce((acc, item) => acc + item.count, 0)}{" "}
                                {lang === "zh-Hant" ? "題" : "rated"}
                              </span>
                            </div>
                            <div className="space-y-2.5">
                              {starCounts.map(({ star, count }) => {
                                const pct = count > 0 ? Math.max(6, Math.round((count / maxStarCount) * 100)) : 0;
                                return (
                                  <div key={star} className="flex items-center gap-3 text-xs">
                                    <span className="w-20 font-mono text-zinc-800 shrink-0">
                                      {"★".repeat(star)}
                                      <span className="text-zinc-300">{"★".repeat(5 - star)}</span>
                                    </span>
                                    <div className="flex-1 h-2.5 rounded-full bg-zinc-100 overflow-hidden">
                                      <div
                                        className="h-full rounded-full bg-zinc-950 transition-all"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                    <span className="w-12 text-right font-mono font-semibold text-zinc-900">
                                      {count}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* TWO PIE CHARTS FOR CATEGORIES AND TIME SPENT */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {/* Pie Chart 1: Tasks */}
                      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm text-left flex flex-col justify-between">
                        <div>
                          <h4 className="font-extrabold text-slate-800 text-sm font-display">學科規劃任務分佈 (任務數量)</h4>
                          <p className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">Total Tasks Scheduled per Category</p>
                        </div>
                        <div className="h-64 flex items-center justify-center mt-4">
                          {taskData.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                              <PieChart>
                                <Pie
                                  data={taskData}
                                  cx="50%"
                                  cy="50%"
                                  innerRadius={55}
                                  outerRadius={75}
                                  paddingAngle={4}
                                  dataKey="value"
                                >
                                  {taskData.map((entry, index) => (
                                    <Cell key={`cell-${index}`} fill={entry.color} />
                                  ))}
                                </Pie>
                                <Tooltip 
                                  formatter={(value: any) => [`${value} 個任務`, "規劃數量"]}
                                  contentStyle={{ background: "#1e293b", borderRadius: "12px", border: "none", color: "#fff", fontSize: "11px" }}
                                />
                                <Legend verticalAlign="bottom" height={36} iconSize={10} iconType="circle" wrapperStyle={{ fontSize: "11px" }} />
                              </PieChart>
                            </ResponsiveContainer>
                          ) : (
                            <div className="text-slate-400 text-xs py-10">尚無學科分類任務數據</div>
                          )}
                        </div>
                      </div>

                      {/* Pie Chart 2: Time spent */}
                      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm text-left flex flex-col justify-between">
                        <div>
                          <h4 className="font-extrabold text-slate-800 text-sm font-display">實際學習時間投入比例</h4>
                          <p className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">Time Investment (Minutes Spent per Category)</p>
                        </div>
                        <div className="h-64 flex items-center justify-center mt-4">
                          {timeData.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                              <PieChart>
                                <Pie
                                  data={timeData}
                                  cx="50%"
                                  cy="50%"
                                  innerRadius={55}
                                  outerRadius={75}
                                  paddingAngle={4}
                                  dataKey="value"
                                >
                                  {timeData.map((entry, index) => (
                                    <Cell key={`cell-${index}`} fill={entry.color} />
                                  ))}
                                </Pie>
                                <Tooltip 
                                  formatter={(value: any) => [`${value} 分鐘`, "時間投入"]}
                                  contentStyle={{ background: "#1e293b", borderRadius: "12px", border: "none", color: "#fff", fontSize: "11px" }}
                                />
                                <Legend verticalAlign="bottom" height={36} iconSize={10} iconType="circle" wrapperStyle={{ fontSize: "11px" }} />
                              </PieChart>
                            </ResponsiveContainer>
                          ) : (
                            <div className="text-slate-400 text-xs py-10">尚無已完成任務的時間統計</div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Monochrome LeetCode / GitHub Style Activity Calendar */}
                    <ActivityHeatmap
                      activityHeatmap={displayStats?.activityHeatmap || {}}
                      activeDays={displayStats?.activeDays || 0}
                      currentStreak={displayStats?.currentStreak || 0}
                      maxStreak={displayStats?.maxStreak || 0}
                      lang={lang}
                    />
                  </div>
                );
              })()}

              {/* --- VIEW: LIBRARY (INDEX + FULL-WIDTH READING + HOVER DRAWER) --- */}
              {activeTab === "reading" && (
                <EditorialReaderView
                  notes={notes}
                  tasks={tasks}
                  lang={lang}
                  onNoteCreated={() => void fetchData()}
                  onPracticeLogged={() => fetchData()}
                  onOpenRevisionTask={(task) => {
                    setRevisionCardInitialMode("setup");
                    setActiveRevisionCardTask(task);
                  }}
                  onCopyQuizPrompt={(note) => {
                    const prompt = `請根據以下筆記內容，為我設計 3 題主動回憶測驗（包含 2 題簡答題與 1 題情境應用題），並在我作答後逐題給予回饋：\n\n# ${note.title}\n\n${note.content}`;
                    void navigator.clipboard?.writeText(prompt);
                  }}
                />
              )}

              {/* --- VIEW: INTERLEAVED RECALL (CROSS-NOTE PRACTICE) --- */}
              {activeTab === "interleaved" && (
                <InterleavedPracticeView
                  notes={notes}
                  tasks={tasks}
                  lang={lang}
                  onRefresh={fetchData}
                />
              )}

              {/* --- VIEW: CUSTOMIZABLE SCHEMA SOURCE --- */}
              {activeTab === "schema" && (
                <SchemaSourcePanel lang={lang} onImported={() => void fetchData()} />
              )}

              {activeTab === "coach" && (
                <CoachPanel notes={notes} lang={lang} onRefreshData={fetchData} />
              )}

              {/* --- VIEW 5: GOOGLE CALENDAR SYNC CONSOLE --- */}
              {activeTab === "sync" && (
                <div className="max-w-xl mx-auto bg-white rounded-3xl border border-slate-200 p-8 text-left shadow-sm space-y-6" id="view-sync">
                  <div className="flex items-center space-x-3 border-b border-slate-100 pb-4">
                    <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl">
                      <FolderSync size={22} className="animate-spin" />
                    </div>
                    <div>
                      <h3 className="font-extrabold text-slate-800 text-sm font-display">Google Calendar 連接主控台</h3>
                      <p className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">Sync with cloud calendar</p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    {googleUser && (
                      <div className="bg-slate-50 p-4 rounded-2xl flex items-center space-x-3.5 border border-slate-200/50 text-xs">
                        <img 
                          src={googleUser.photoURL} 
                          alt="avatar" 
                          className="w-10 h-10 rounded-full border border-slate-200"
                          referrerPolicy="no-referrer"
                        />
                        <div>
                          <p className="font-bold text-slate-800">{googleUser.displayName}</p>
                          <p className="text-slate-400 font-mono">{googleUser.email}</p>
                        </div>
                      </div>
                    )}

                    <div className="text-xs text-slate-600 leading-relaxed space-y-2">
                      <p>
                        您可以將 Mentorion 行事曆上的「新學 (New)」與「複習 (Revision)」任務，<strong>一鍵同步</strong> 匯出至您的 Google Calendar 行事曆中。
                      </p>
                      <p>
                        同步後，Google 日曆上將會在對應的日期與時段為您產生完整的複習提醒！
                      </p>
                    </div>

                    {syncStatusMsg && (
                      <div className="bg-blue-50/50 border border-blue-100 p-4 rounded-xl text-[11px] text-blue-700 font-semibold font-mono">
                        {syncStatusMsg}
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-3 pt-4">
                      {!googleAccessToken ? (
                        <button
                          onClick={handleConnectGoogle}
                          className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-blue-600/10 flex items-center justify-center space-x-1.5"
                        >
                          <FolderSync size={14} />
                          <span>連接 Google Calendar 帳戶</span>
                        </button>
                      ) : (
                        <>
                          <button
                            onClick={handleExportToGcal}
                            disabled={isSyncingGcal}
                            className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-blue-600/10 flex items-center justify-center space-x-1.5 disabled:opacity-50"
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
                            className="w-full py-3 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs rounded-xl transition-all"
                          >
                            取消連結
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

            </div>
          )}
        </div>
      </main>

      {/* --- MODAL: ACTIVE RECALL REVISION CARD (Unified Markdown + Quiz Setup + 3-mode Delete) --- */}
      {activeRevisionCardTask && (() => {
        const matchedNote = notes.find((n) => n.id === activeRevisionCardTask.note_id) ?? {
          id: activeRevisionCardTask.note_id,
          title: activeRevisionCardTask.note_title,
          content: activeRevisionCardTask.note_content,
          category: activeRevisionCardTask.note_category,
          type: activeRevisionCardTask.note_type,
          pattern: activeRevisionCardTask.note_pattern,
          created_at: "",
          first_date: activeRevisionCardTask.note_first_date,
          ease_factor: activeRevisionCardTask.ease_factor || 2.5,
          interval_days: activeRevisionCardTask.interval_days || 0,
          repetitions: activeRevisionCardTask.repetitions || 0,
        };
        return (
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
            onUpdateEaseFactor={handleUpdateEaseFactor}
            onRescheduleTask={handleRescheduleTask}
          />
        );
      })()}

      {/* --- MODAL: COMPLETE WITH SM-2 RATING POPUP (Pattern C Only) --- */}
      {completingTask && (
        <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl shadow-xl border border-slate-200 max-w-md w-full overflow-hidden animate-scaleIn text-left">
            <div className="flex justify-between items-center p-5 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center space-x-2">
                <Sparkles size={18} className="text-blue-600 animate-pulse" />
                <h3 className="font-extrabold text-slate-800 text-xs uppercase tracking-widest font-display">自我記憶熟練度打分</h3>
              </div>
              <button
                onClick={() => setCompletingTask(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg transition-all"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="space-y-1">
                <p className="text-[10px] text-blue-600 font-bold uppercase tracking-widest">
                  {completingTask.note_category}
                </p>
                <h4 className="text-base font-extrabold text-slate-800 leading-snug">
                  {completingTask.note_title}
                </h4>
              </div>

              {/* SM-2 Description helper */}
              <div className="bg-slate-50 border border-slate-200/50 p-4 rounded-2xl text-[11px] text-slate-500 leading-relaxed space-y-1">
                <p className="font-bold text-slate-700">如何選擇適合的分數？</p>
                <p><strong>1 - 2分</strong>：完全忘記或答錯（系統將在明天重新排定複習）</p>
                <p><strong>3分</strong>：想很久才勉強答對（臨界熟悉，需經常複習）</p>
                <p><strong>4 - 5分</strong>：毫無難度且能立刻完美作答（間隔將倍數放大）</p>
              </div>

              {/* Rating Button Matrix */}
              <div className="grid grid-cols-5 gap-2.5 pt-2">
                {[1, 2, 3, 4, 5].map(ratingVal => (
                  <button
                    key={ratingVal}
                    type="button"
                    onClick={() => setCompletingRating(ratingVal)}
                    className={`h-14 rounded-2xl border flex flex-col items-center justify-center transition-all cursor-pointer ${
                      completingRating === ratingVal
                        ? "border-blue-500 bg-blue-50 text-blue-600 font-extrabold shadow-sm ring-1 ring-blue-500"
                        : "border-slate-200 hover:border-slate-300 text-slate-500 hover:bg-slate-50"
                    }`}
                  >
                    <span className="text-lg leading-none font-display">{ratingVal}</span>
                    <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                      {ratingVal === 1 ? "完全忘" : ratingVal === 3 ? "勉強對" : ratingVal === 5 ? "超流暢" : "分數"}
                    </span>
                  </button>
                ))}
              </div>

              {/* Anchor Date Configurator */}
              <div className="pt-4 border-t border-slate-100 space-y-2">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">計算下次複習的基準日 (Anchor Date)</span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setAnchorOption("B")}
                    className={`py-2.5 px-3 rounded-xl border text-left flex flex-col justify-between transition-all ${
                      anchorOption === "B"
                        ? "border-blue-500 bg-blue-50/20 text-blue-700 font-semibold"
                        : "border-slate-200 hover:bg-slate-50 text-slate-500"
                    }`}
                  >
                    <span className="font-bold">以原訂排程日為準</span>
                    <span className="text-[9px] text-slate-400 mt-0.5">不因拖延打亂規律</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAnchorOption("A")}
                    className={`py-2.5 px-3 rounded-xl border text-left flex flex-col justify-between transition-all ${
                      anchorOption === "A"
                        ? "border-blue-500 bg-blue-50/20 text-blue-700 font-semibold"
                        : "border-slate-200 hover:bg-slate-50 text-slate-500"
                    }`}
                  >
                    <span className="font-bold">以實際完成日為準 (今天)</span>
                    <span className="text-[9px] text-slate-400 mt-0.5">今天起算複習間隔</span>
                  </button>
                </div>
              </div>

              <div className="flex gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setCompletingTask(null)}
                  className="w-1/2 py-3 border border-slate-200 text-slate-500 hover:bg-slate-50 font-bold text-xs rounded-xl transition-all"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleRatingSubmit}
                  className="w-1/2 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-blue-600/10"
                >
                  確認並登錄評分
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <DailyModeSettingsModal
        open={dailyModeOpen}
        status={dailyMode}
        lang={lang}
        onClose={() => setDailyModeOpen(false)}
        onSave={saveDailyMode}
      />

      <SettingsModal
        open={settingsOpen}
        lang={lang}
        onChangeLang={handleChangeLang}
        onLlmStatusChanged={refreshLlmStatus}
        onClose={() => setSettingsOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ""}
        message={confirmState?.message ?? ""}
        confirmLabel={confirmState?.confirmLabel ?? (lang === "zh-Hant" ? "確認" : "Confirm")}
        cancelLabel={lang === "zh-Hant" ? "取消" : "Cancel"}
        destructive={confirmState?.destructive}
        busy={confirmBusy}
        onConfirm={async () => {
          if (!confirmState || confirmBusy) return;
          setConfirmBusy(true);
          try {
            await confirmState.onConfirm();
            setConfirmState(null);
          } finally {
            setConfirmBusy(false);
          }
        }}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
