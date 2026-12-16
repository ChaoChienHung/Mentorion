export interface Note {
  id: number;
  title: string;
  content: string;
  category: string;
  type: "new" | "practice";
  pattern: "A" | "B" | "C";
  created_at: string;
  first_date: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  completed_tasks?: number;
  pending_tasks?: number;
  source_id?: string | null;
  source_doc_id?: string | null;
  file_path?: string | null;
  is_editable?: boolean;
  question_ids?: string[];
  last_reviewed_at?: string | null;
  next_review_date?: string | null;
}

export interface Task {
  id: number;
  note_id: number;
  note_title: string;
  note_content: string;
  note_category: string;
  note_type: "new" | "practice";
  note_pattern: "A" | "B" | "C";
  note_first_date: string;
  type: "new" | "practice" | "revision";
  scheduled_date: string; // YYYY-MM-DD
  revision_number: number;
  time_start: string | null;
  time_end: string | null;
  is_completed: number; // 0 or 1
  completed_at: string | null;
  is_archived: number; // 0 or 1
  user_rating: number | null;
  gcal_event_id: string | null;
  ease_factor?: number;
  repetitions?: number;
  interval_days?: number;
  series_completed_count?: number;
  prev_completed_at?: string | null;
}

export interface JournalEvent {
  id: number;
  type: "note_created" | "review_done" | "manual_review";
  title: string;
  remarks: string | null;
  event_date: string; // YYYY-MM-DD
  note_id: number | null;
  note_title?: string;
  created_at: string;
}

export interface CategoryStat {
  category: string;
  completed: number;
  uncompleted: number;
  total: number;
  timeSpentMinutes?: number;
}

export interface DailyPoints {
  scheduled_date: string;
  scheduled_points: number;
  completed_points: number;
}

export type QuestionDifficultyStars = 1 | 2 | 3 | 4 | 5;

export interface QuizQuestion {
  id?: string;
  type:
    | "mcq"
    | "multi_select"
    | "short_answer"
    | "true_false"
    | "open"
    | "short_essay"
    | "essay"
    | "fill_in_blank";
  bloom_level?: "recall" | "understand" | "apply" | "analyze" | null;
  difficulty?: QuestionDifficultyStars | number | null;
  prompt: string;
  options?: string[];
  answer?: string | boolean;
  /** multi_select: every correct option (one or more), in option order. */
  answers?: string[];
  blanks?: string[];
  rubric?: string[];
  reference_points?: string[];
  explanation?: string;
  source: "sidecar" | "inline_schema" | "llm" | "bank" | "manual";
  note_ids?: number[];
  category?: string | null;
  linked_note_titles?: string[];
  owner_note_id?: number | null;
  owner_note_title?: string | null;
  owner_note_category?: string;
  owner_note_pattern?: "A" | "B" | "C";
  owner_has_revision?: boolean;
  former_note_title?: string | null;
  former_source_doc_id?: string | null;
  mastery_score?: number;
}

export interface QuestionMasteryItem {
  mastery_score: number;
  attempts: number;
  correct_count: number;
  last_practiced_at: string | null;
  next_review_date: string | null;
}

export interface ActivityHeatmapDay {
  tasks: number;
  questions: number;
  points: number;
  total: number;
}

export interface GenreStat {
  genre: string;
  totalNotes: number;
  completedSeries: number;
  completedNew?: number;
  completedRevision?: number;
  completedPractice?: number;
  overdueCount?: number;
  completedTasks: number;
  questionsAnswered: number;
}

export interface TodayStudyLoad {
  points: number;
  newCount: number;
  revisionCount: number;
  practiceCount: number;
}

export interface StatsResponse {
  totalCompletedNew: number;
  totalCompletedRevision: number;
  totalCompletedPractice: number;
  totalNotes: number;
  completedSeries?: number;
  availableGenres?: string[];
  selectedGenres?: string[];
  genreStats?: GenreStat[];
  totalQuestionsAnswered?: number;
  questionsByDifficulty?: Record<string, number>;
  activityHeatmap?: Record<string, ActivityHeatmapDay>;
  activeDays?: number;
  currentStreak?: number;
  maxStreak?: number;
  categories: CategoryStat[];
  overdueCount: number;
  todayDueRevisionsCompleted?: number;
  todayDueRevisionsTotal?: number;
  todayStudyLoad?: TodayStudyLoad;
  deficitPoints: number;
  dailyPoints: DailyPoints[];
}

// Daily Study Mode (backend/app/schemas/daily_mode.py)
export interface DailyModeSettings {
  enabled: boolean;
  start_date: string;
  end_date: string | null;
  daily_target: number;
}

export interface DailyModeDay {
  date: string;
  completed: number;
  target: number;
  shortfall: number;
}

export interface DailyModeStatus {
  settings: DailyModeSettings;
  today: string;
  phase: "off" | "upcoming" | "active" | "ended";
  today_completed: number;
  today_target: number;
  today_remaining: number;
  debt: number;
  debt_days: DailyModeDay[];
  completed_in_range: number;
}

export interface User {
  id: number;
  username: string;
  email: string;
  is_active: boolean;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}
