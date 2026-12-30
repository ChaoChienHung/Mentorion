from .base import Base
from sqlalchemy.types import JSON
from sqlalchemy import Column, Integer, String, Float, ForeignKey, Boolean, Text
from sqlalchemy import literal_column
from sqlalchemy.orm import object_session

class Item(Base):
    __tablename__ = "items"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, index=True)
    data = Column(JSON)

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(String, nullable=False)

class SchemaSource(Base):
    __tablename__ = "schema_sources"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    source_dir = Column(String, nullable=False, unique=True)
    schema_name = Column(String, nullable=False, default="nexus")
    default_pattern = Column(String, nullable=False, default="C")
    only_fresh = Column(Boolean, nullable=False, default=True)
    enabled = Column(Boolean, nullable=False, default=True)
    created_at = Column(String, nullable=False)


class Note(Base):
    __tablename__ = "notes"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, server_default="1")
    source_id = Column(Integer, ForeignKey("schema_sources.id", ondelete="SET NULL"), nullable=True)
    source_doc_id = Column(String, nullable=True, index=True)
    file_path = Column(String, nullable=True)
    # Unused NOT NULL column kept so existing databases still accept inserts.
    # Links live in `note_questions` (see `question_ids`).
    legacy_question_ids = Column("question_ids", JSON, nullable=False, default=list)
    title = Column(String, nullable=False, index=True)
    content = Column(String, nullable=False, default="")
    # Classification: 1-3 tag ids, the first is the main tag (see domain/tags.py).
    tags = Column(JSON, nullable=False, default=list, server_default="[]")
    # Pre-tag category, kept unread (NOT NULL in existing databases).
    legacy_category = Column("category", String, nullable=False, default="Other")
    type = Column(String, nullable=False, default="new")
    pattern = Column(String, nullable=False, default="C")
    created_at = Column(String, nullable=False)
    first_date = Column(String, nullable=False)
    last_reviewed_at = Column(String, nullable=True)
    next_review_date = Column(String, nullable=True)
    ease_factor = Column(Float, nullable=False, default=2.5)
    interval_days = Column(Integer, nullable=False, default=0)
    repetitions = Column(Integer, nullable=False, default=0)
    # FSRS memory state (Pattern C); NULL until the first grade or the startup SM-2 conversion.
    stability = Column(Float, nullable=True)
    difficulty = Column(Float, nullable=True)
    # Review status: "active" (複習中) or "archived" (封存: no tasks, no quiz pool; schedule kept).
    status = Column(String, nullable=False, default="active", server_default="active")

    @property
    def question_ids(self) -> list[str]:
        """Ordered question IDs linked to this note, read live from `note_questions`."""
        session = object_session(self)
        if session is None or self.id is None:
            return []
        rows = (
            session.query(NoteQuestion.question_id)
            .join(Question, Question.id == NoteQuestion.question_id)
            .filter(NoteQuestion.note_id == self.id)
            .order_by(literal_column("questions.rowid").asc())
            .all()
        )
        return [row[0] for row in rows]


class Question(Base):
    """First-class question bank row. `payload` stores the validated QuizQuestionItem body;
    note links live only in `note_questions` (SSOT for `note_ids` / `owner_note_id`)."""

    __tablename__ = "questions"

    id = Column(String, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, server_default="1", index=True)
    type = Column(String, nullable=False, index=True)
    prompt = Column(Text, nullable=False)
    # Only for questions without a note; linked ones show their owner note's tags.
    tags = Column(JSON, nullable=False, default=list, server_default="[]")
    legacy_category = Column("category", String, nullable=True, index=True)
    difficulty = Column(Integer, nullable=True)
    source = Column(String, nullable=False, default="llm")
    payload = Column(JSON, nullable=False, default=dict)
    # Review status: "active" (複習中) or "archived" (封存: out of every quiz pool; mastery kept).
    status = Column(String, nullable=False, default="active", server_default="active", index=True)
    created_at = Column(String, nullable=False)
    updated_at = Column(String, nullable=False)


class NoteQuestion(Base):
    """Ordered many-to-many link; the lowest `position` is the question's owner note."""

    __tablename__ = "note_questions"

    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True, index=True)
    question_id = Column(String, ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True, index=True)
    position = Column(Integer, nullable=False, default=0)

class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=False)
    type = Column(String, nullable=False)
    scheduled_date = Column(String, nullable=False)
    revision_number = Column(Integer, nullable=False, default=0)
    time_start = Column(String, nullable=True)
    time_end = Column(String, nullable=True)
    is_completed = Column(Integer, nullable=False, default=0)
    completed_at = Column(String, nullable=True)
    is_archived = Column(Integer, nullable=False, default=0)
    user_rating = Column(Integer, nullable=True)
    gcal_event_id = Column(String, nullable=True)

class ReviewLog(Base):
    __tablename__ = "review_logs"

    id = Column(Integer, primary_key=True, index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True)
    time = Column(String, nullable=False)
    grade = Column(Integer, nullable=False)
    feedback = Column(String, nullable=True)

class JournalEvent(Base):
    __tablename__ = "journal_events"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, server_default="1")
    type = Column(String, nullable=False)
    title = Column(String, nullable=False)
    remarks = Column(String, nullable=True)
    event_date = Column(String, nullable=False)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(String, nullable=False)


class NoteResource(Base):
    __tablename__ = "note_resources"

    id = Column(Integer, primary_key=True, index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=True, index=True)
    topic = Column(String, nullable=True, index=True)
    title = Column(String, nullable=False)
    url = Column(String, nullable=False)
    source_type = Column(String, nullable=False, default="web")
    relevance_note = Column(String, nullable=False, default="")
    summary = Column(String, nullable=True)
    created_at = Column(String, nullable=False)


class QuestionAttempt(Base):
    __tablename__ = "question_attempts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, server_default="1", index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True, index=True)
    question_id = Column(String, nullable=False, index=True)
    difficulty_stars = Column(Integer, nullable=True)
    is_correct = Column(Boolean, nullable=True)
    mastery_rating = Column(Integer, nullable=True)
    mode = Column(String, nullable=False, default="quiz")
    created_at = Column(String, nullable=False)
    # Question FSRS state before this attempt, so 「算我答對」 can re-grade it (NULL = no state yet).
    prev_stability = Column(Float, nullable=True)
    prev_difficulty = Column(Float, nullable=True)
    prev_practiced_at = Column(String, nullable=True)


class QuestionMastery(Base):
    __tablename__ = "question_mastery"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, server_default="1", index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True, index=True)
    question_id = Column(String, nullable=False, index=True)
    difficulty_stars = Column(Integer, nullable=True)
    mastery_score = Column(Integer, nullable=False, default=0)
    attempts = Column(Integer, nullable=False, default=0)
    correct_count = Column(Integer, nullable=False, default=0)
    last_practiced_at = Column(String, nullable=True)
    next_review_date = Column(String, nullable=True)
    # FSRS memory state; mastery_score is the 0-6 level derived from stability.
    stability = Column(Float, nullable=True)
    difficulty = Column(Float, nullable=True)




class QuickNote(Base):
    """Loose Markdown note (see schemas/quick_note.py); separate from review `notes`, never scheduled."""

    __tablename__ = "quick_notes"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String, nullable=False)
    content = Column(Text, nullable=False, default="")
    pinned = Column(Boolean, nullable=False, default=False)
    created_at = Column(String, nullable=False)
    updated_at = Column(String, nullable=False)


class NoteHighlight(Base):
    """Text a reader marked in a note (see schemas/highlight.py). The page picks `id`, unique within the note."""

    __tablename__ = "note_highlights"

    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True)
    id = Column(String, primary_key=True)
    quote = Column(Text, nullable=False)
    prefix = Column(String, nullable=False, default="")
    suffix = Column(String, nullable=False, default="")
    color = Column(String, nullable=False)
    created_at = Column(String, nullable=False)


class DailyStudySettings(Base):
    """Per-user Daily Study Mode settings (see schemas/daily_mode.py)."""

    __tablename__ = "daily_study_settings"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    enabled = Column(Boolean, nullable=False, default=False)
    start_date = Column(String, nullable=False)
    end_date = Column(String, nullable=True)
    daily_target = Column(Integer, nullable=False, default=10)
    updated_at = Column(String, nullable=False)


class QuizMixSettings(Base):
    """Per-user adaptive question mix (see schemas/quiz_mix.py)."""

    __tablename__ = "quiz_mix_settings"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    enabled = Column(Boolean, nullable=False, default=False)
    # Customized percentages for levels 0-6; NULL = the defaults in domain/quiz_mix.py.
    levels = Column(JSON(none_as_null=True), nullable=True)
    updated_at = Column(String, nullable=False)


class StudyCompletion(Base):
    """Immutable completion ledger decoupled from mutable Task / Note lifecycles."""

    __tablename__ = "study_completions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True, index=True)
    task_type = Column(String, nullable=False)
    scheduled_date = Column(String, nullable=False, index=True)
    completed_at = Column(String, nullable=True)
    # Snapshot of the note's tags, used once the note is deleted.
    tags = Column(JSON, nullable=False, default=list, server_default="[]")
    legacy_category = Column("category", String, nullable=False, default="Other")
    duration_minutes = Column(Integer, nullable=False, default=0)
    user_rating = Column(Integer, nullable=True)
    revision_number = Column(Integer, nullable=False, default=0)
    questions_answered = Column(Integer, nullable=False, default=0, server_default="0")


class TagDefinition(Base):
    """Tag list copied from a synced source (`domain/tags.py`); empty = any tag is accepted."""

    __tablename__ = "tag_definitions"

    id = Column(String, primary_key=True)
    labels = Column(JSON, nullable=False, default=dict)
    description = Column(String, nullable=False, default="")
    position = Column(Integer, nullable=False, default=0)
    source = Column(String, nullable=False, default="")


class AppMigration(Base):
    """One-time data conversions already applied (e.g. SM-2 0-5 ratings -> four-level grades)."""

    __tablename__ = "app_migrations"

    name = Column(String, primary_key=True)
    applied_at = Column(String, nullable=False)


class SyncBatch(Base):
    """Offline batches already applied (docs/specs/phone-access-spec.md §6), so a resend changes nothing."""

    __tablename__ = "sync_batches"

    id = Column(String, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    applied_at = Column(String, nullable=False)
    # What was skipped and why; a resend gets the same answer.
    result = Column(JSON, nullable=False, default=dict)
