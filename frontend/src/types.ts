export interface Note {
  id: number;
  title: string;
  content: string;
  tags: string[];
  /** One source summed up, or several combined; from the note's file. */
  kind?: "wiki" | "synthesis";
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
  /** FSRS memory state (Pattern C); null until the first grade. */
  stability?: number | null;
  difficulty?: number | null;
  /** 0–6 from the backend; 6 = 已熟練 (label only, the note keeps rotating every 180 days). */
  mastery_level?: number;
  /** 複習中 / 封存. Archived notes have no active tasks and stay out of the quiz pool. */
  status?: ReviewStatus;
}

export type ReviewStatus = "active" | "archived";

export interface Task {
  id: number;
  note_id: number;
  note_title: string;
  note_content: string;
  note_tags: string[];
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
  stability?: number | null;
  difficulty?: number | null;
  mastery_level?: number;
  note_status?: ReviewStatus;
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

export interface TagTimeStat {
  tag: string;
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

/** One variable of a parameterized question: explicit `values`, or `min`..`max` by `step`. */
export interface QuestionVariableSpec {
  min?: number;
  max?: number;
  step?: number;
  values?: number[];
}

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
  /** Parameterized question template: `{{formula}}` in the text, filled in by the backend when served. */
  variables?: Record<string, QuestionVariableSpec> | null;
  /** Set on served copies of a parameterized question: the numbers drawn for this session. */
  variable_values?: Record<string, number> | null;
  source: "sidecar" | "inline_schema" | "llm" | "bank" | "manual";
  note_ids?: number[];
  /** The owner note's tags when linked, the question's own otherwise. */
  tags?: string[];
  linked_note_titles?: string[];
  owner_note_id?: number | null;
  owner_note_title?: string | null;
  owner_note_pattern?: "A" | "B" | "C";
  owner_has_revision?: boolean;
  former_note_title?: string | null;
  /** 複習中 / 封存 (archived questions never enter a quiz pool). */
  status?: ReviewStatus;
  former_source_doc_id?: string | null;
  mastery_score?: number;
}

/** Mirrors backend `schemas/quiz.py` QuestionBank* models (GET /api/questions). */
export interface QuestionBankLinkedNote {
  id: number;
  title: string;
  tags: string[];
}

export interface QuestionBankEntry {
  question: QuizQuestion;
  linked_notes: QuestionBankLinkedNote[];
  mastery_score: number | null;
  attempts: number;
  correct_count: number;
  last_practiced_at: string | null;
  next_review_date?: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface QuestionBankFacetCount {
  value: string;
  count: number;
}

export interface QuestionBankListResponse {
  total: number;
  count: number;
  items: QuestionBankEntry[];
  facets: {
    tags: QuestionBankFacetCount[];
    notes: { id: number; title: string; count: number }[];
    types: QuestionBankFacetCount[];
    unlinked_count: number;
    archived_count?: number;
  };
}

export type QuestionBankLinkFilter = "all" | "linked" | "unlinked";
export type QuestionBankMasteryFilter = "all" | "unseen" | "weak" | "fair" | "mastered" | "learned";
export type QuestionBankSort = "newest" | "oldest" | "mastery_asc" | "mastery_desc";
export type QuestionBankStatusFilter = "all" | "active" | "archived";

/** Pre-applied filter when another view opens the Question Bank tab. */
export interface QuestionBankInitialFilter {
  link?: QuestionBankLinkFilter;
  noteId?: number;
}

export interface QuestionMasteryItem {
  mastery_score: number;
  attempts: number;
  correct_count: number;
  last_practiced_at: string | null;
  next_review_date: string | null;
  stability?: number | null;
  difficulty?: number | null;
  /** Answered right on this device and not synced yet: the backend has not set the next date. */
  pending_sync?: boolean;
}

export interface ActivityHeatmapDay {
  tasks: number;
  questions: number;
  points: number;
  total: number;
}

export interface TagStat {
  tag: string;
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
  corePoints?: number;
  electivePoints?: number;
  newCount: number;
  revisionCount: number;
  practiceCount: number;
  corePracticeCount?: number;
  electivePracticeCount?: number;
}

export interface StatsResponse {
  totalCompletedNew: number;
  totalCompletedRevision: number;
  totalCompletedPractice: number;
  totalNotes: number;
  completedSeries?: number;
  availableTags?: string[];
  selectedTags?: string[];
  tagStats?: TagStat[];
  totalQuestionsAnswered?: number;
  /** Answers per question type; `unknown` = the question was deleted. */
  questionsByType?: Record<string, number>;
  questionsByDifficulty?: Record<string, number>;
  activityHeatmap?: Record<string, ActivityHeatmapDay>;
  activeDays?: number;
  currentStreak?: number;
  maxStreak?: number;
  timeByTag: TagTimeStat[];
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
  today_new_count?: number;
  today_qualifying_practice_count?: number;
  debt: number;
  debt_days: DailyModeDay[];
  completed_in_range: number;
  new_points?: number;
  practice_points?: number;
  practice_min_questions?: number;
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
