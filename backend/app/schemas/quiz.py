from __future__ import annotations

from typing import Annotated, Any, Dict, List, Literal, Optional, Union
from pydantic import BaseModel, BeforeValidator, Field, model_validator

from .tags import TagList
from backend.app.core.question_variables import check_templates, validate_variable_specs

QuestionSource = Literal["sidecar", "inline_schema", "llm", "bank", "manual"]
QuestionType = Literal[
    "mcq",
    "multi_select",
    "short_answer",
    "true_false",
    "open",
    "short_essay",
    "essay",
    "fill_in_blank",
]
BloomLevel = Literal["recall", "understand", "apply", "analyze"]

_LEGACY_DIFFICULTY_MAP = {
    "beginner": 2,
    "medium": 3,
    "hard": 4,
}


def _coerce_difficulty_stars(value: Any) -> Optional[int]:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("difficulty must be an integer 1..5 (not bool)")
    if isinstance(value, int):
        if 1 <= value <= 5:
            return value
        raise ValueError("difficulty must be between 1 and 5")
    if isinstance(value, str):
        s = value.strip().lower()
        if not s:
            return None
        if s in _LEGACY_DIFFICULTY_MAP:
            return _LEGACY_DIFFICULTY_MAP[s]
        if s in {"1", "2", "3", "4", "5"}:
            return int(s)
    raise ValueError("difficulty must be an integer 1..5 (or legacy beginner/medium/hard)")


QuestionDifficulty = Annotated[Literal[1, 2, 3, 4, 5], BeforeValidator(_coerce_difficulty_stars)]


class QuestionVariable(BaseModel):
    """One variable of a parameterized question: an explicit `values` list, or `min`..`max` by `step`."""

    min: Optional[float] = None
    max: Optional[float] = None
    step: Optional[float] = None
    values: Optional[List[float]] = None


def _variables_from_list(value: Any) -> Any:
    # LLM tool schemas cannot express free-form object keys, so generation uses a list of
    # `{name, min, max, step, values}`; store it keyed by name.
    if isinstance(value, list):
        out: Dict[str, Any] = {}
        for item in value:
            if not isinstance(item, dict) or not str(item.get("name") or "").strip():
                raise ValueError("each variable needs a name")
            spec = {k: v for k, v in item.items() if k != "name"}
            out[str(item["name"]).strip()] = spec
        return out or None
    return value


# Review status shared by questions and notes: 複習中 / 封存 (archived: out of every quiz pool, schedule kept).
ReviewStatus = Literal["active", "archived"]


class BaseQuizQuestion(BaseModel):
    id: Optional[str] = None
    # Row-owned (questions.status); never part of the stored payload or LLM output.
    status: ReviewStatus = "active"
    note_ids: List[int] = Field(default_factory=list)
    owner_note_id: Optional[int] = None
    # Row-owned: the owner note's tags when linked, the question's own tags otherwise.
    tags: List[str] = Field(default_factory=list)
    source_doc_id: Optional[str] = None
    former_note_title: Optional[str] = None
    former_source_doc_id: Optional[str] = None
    bloom_level: Optional[BloomLevel] = None
    difficulty: Optional[QuestionDifficulty] = None
    prompt: str = Field(..., min_length=1)
    explanation: Optional[str] = None
    source: QuestionSource = "llm"
    # Parameterized questions: `{{expr}}` templates in the text are filled from these variables each
    # time the question is served (`core/question_variables.py`). Served copies carry `variable_values`.
    variables: Annotated[Optional[Dict[str, QuestionVariable]], BeforeValidator(_variables_from_list)] = None
    variable_values: Optional[Dict[str, float]] = None

    @model_validator(mode="after")
    def check_variable_templates(self) -> "BaseQuizQuestion":
        if not self.variables:
            self.variables = None
            return self
        specs = {k: v.model_dump(exclude_none=True) for k, v in self.variables.items()}
        validate_variable_specs(specs)
        check_templates({**self.model_dump(exclude={"variables"}), "variables": specs})
        return self

    @model_validator(mode="after")
    def sync_note_links(self) -> "BaseQuizQuestion":
        deduped: List[int] = []
        for nid in self.note_ids:
            if isinstance(nid, int) and nid > 0 and nid not in deduped:
                deduped.append(nid)
        if not deduped and self.owner_note_id is not None and self.owner_note_id > 0:
            deduped = [self.owner_note_id]
        self.note_ids = deduped
        self.owner_note_id = deduped[0] if deduped else None
        return self


class MCQQuestion(BaseQuizQuestion):
    type: Literal["mcq"] = "mcq"
    options: List[str] = Field(..., min_length=2)
    answer: str = Field(..., min_length=1)

    @model_validator(mode="after")
    def validate_answer_in_options(self) -> "MCQQuestion":
        if self.answer not in self.options:
            if self.answer.isdigit():
                idx = int(self.answer)
                if 0 <= idx < len(self.options):
                    self.answer = self.options[idx]
                    return self
            raise ValueError("MCQ answer must match one of the provided options")
        return self


def _resolve_option(value: str, options: List[str]) -> Optional[str]:
    if value in options:
        return value
    if value.isdigit():
        idx = int(value)
        if 0 <= idx < len(options):
            return options[idx]
    return None


class MultiSelectQuestion(BaseQuizQuestion):
    """Multiple-answer choice question: one or more options are correct (e.g. pick every synonym)."""

    type: Literal["multi_select"] = "multi_select"
    options: List[str] = Field(..., min_length=2)
    answers: List[str] = Field(..., min_length=1)

    @model_validator(mode="before")
    @classmethod
    def accept_single_answer_field(cls, data: Any) -> Any:
        # LLM replies sometimes use `answer` (a list or one string) instead of `answers`.
        if isinstance(data, dict) and "answers" not in data and "answer" in data:
            data = dict(data)
            raw = data.pop("answer")
            data["answers"] = raw if isinstance(raw, list) else [raw]
        return data

    @model_validator(mode="after")
    def validate_answers_in_options(self) -> "MultiSelectQuestion":
        if len(set(self.options)) != len(self.options):
            raise ValueError("multi_select options must be unique")
        resolved: List[str] = []
        for raw in self.answers:
            match = _resolve_option(str(raw), self.options)
            if match is None:
                raise ValueError("multi_select answers must each match one of the provided options")
            if match not in resolved:
                resolved.append(match)
        # Keep answers in option order so equality checks and display are stable.
        self.answers = [o for o in self.options if o in resolved]
        return self


class ShortAnswerQuestion(BaseQuizQuestion):
    type: Literal["short_answer"] = "short_answer"
    answer: str = Field(..., min_length=1)
    rubric: List[str] = Field(default_factory=list)


class TrueFalseQuestion(BaseQuizQuestion):
    type: Literal["true_false"] = "true_false"
    answer: bool


class OpenQuestion(BaseQuizQuestion):
    type: Literal["open"] = "open"
    reference_points: List[str] = Field(default_factory=list)


class ShortEssayQuestion(BaseQuizQuestion):
    type: Literal["short_essay"] = "short_essay"
    reference_points: List[str] = Field(default_factory=list)
    rubric: List[str] = Field(default_factory=list)


class EssayQuestion(BaseQuizQuestion):
    type: Literal["essay"] = "essay"
    reference_points: List[str] = Field(default_factory=list)
    rubric: List[str] = Field(default_factory=list)


class FillInBlankQuestion(BaseQuizQuestion):
    type: Literal["fill_in_blank"] = "fill_in_blank"
    blanks: List[str] = Field(..., min_length=1)


QuizQuestionItem = Annotated[
    Union[
        MCQQuestion,
        MultiSelectQuestion,
        ShortAnswerQuestion,
        TrueFalseQuestion,
        OpenQuestion,
        ShortEssayQuestion,
        EssayQuestion,
        FillInBlankQuestion,
    ],
    Field(discriminator="type"),
]


class QuestionsSidecarFile(BaseModel):
    version: int = 1
    doc_id: Optional[str] = None
    questions: List[QuizQuestionItem] = Field(default_factory=list)


class QuizLoadRequest(BaseModel):
    note_id: Optional[int] = None
    title: Optional[str] = None
    content: Optional[str] = None
    source_doc_id: Optional[str] = None
    source_dir: Optional[str] = None
    inline_questions: Optional[List[dict]] = None
    generate_if_empty: bool = False
    count: int = Field(default=3, ge=1, le=10)
    question_types: List[QuestionType] = Field(
        default_factory=lambda: ["mcq", "short_answer", "short_essay"]
    )
    # Opt in to the adaptive mix: when the user has it on and the note is known, it replaces `question_types`.
    adaptive_mix: bool = False
    language: Optional[str] = None


class RelatedConceptContext(BaseModel):
    label: str = Field(..., min_length=1)
    relation: str = "relates_to"
    summary: str = ""


class QuizGenerateRequest(BaseModel):
    difficulty: Optional[QuestionDifficulty] = None
    difficulties: List[QuestionDifficulty] = Field(default_factory=list)
    note_id: Optional[int] = None
    source_doc_id: Optional[str] = None
    title: str
    content: str
    count: int = Field(default=3, ge=1, le=10)
    question_types: List[QuestionType] = Field(
        default_factory=lambda: ["mcq", "short_answer", "short_essay"]
    )
    # Opt in to the adaptive mix: when the user has it on and the note is known, it replaces `question_types`.
    adaptive_mix: bool = False
    language: Optional[str] = None
    related_concepts: List[RelatedConceptContext] = Field(default_factory=list)
    avoid_duplicates: bool = True
    save_standalone: bool = False
    # Own tags; ignored while the question is linked to a note.
    tags: Optional[TagList] = None


class QuizResponse(BaseModel):
    questions: List[QuizQuestionItem]
    sources_used: List[QuestionSource]


class EssayGradeRequest(BaseModel):
    note_id: Optional[int] = None
    title: str = ""
    content: str = ""
    prompt: str
    user_answer: str = Field(..., min_length=1)
    reference_answer: str = ""
    reference_points: List[str] = Field(default_factory=list)
    language: str = "zh-Hant"


class EssayGradePromptResponse(BaseModel):
    prompt: str


class EssayGradeResponse(BaseModel):
    # Answer quality 0-5 from the grader; `review_grade` is its four-level schedule grade (0-1 -> 1, 2-3 -> 2, 4 -> 3, 5 -> 4).
    score: int = Field(..., ge=0, le=5)
    review_grade: Optional[int] = Field(default=None, ge=1, le=4)
    is_correct: Optional[bool] = None
    correct_points: List[str] = Field(default_factory=list)
    corrections: List[str] = Field(default_factory=list)
    suggestions: List[str] = Field(default_factory=list)
    summary_feedback: str

    @model_validator(mode="after")
    def derive_is_correct(self) -> "EssayGradeResponse":
        if self.is_correct is None:
            self.is_correct = self.score >= 3
        return self


class QuizPromptRequest(BaseModel):
    """Prompt Bridge: build a copyable question-generation prompt for any external LLM."""
    note_id: Optional[int] = None
    title: str
    content: str
    count: int = Field(default=5, ge=1, le=100)
    question_types: List[QuestionType] = Field(default_factory=lambda: ["mcq"], min_length=1)
    # Opt in to the adaptive mix: when the user has it on and the note is known, it replaces `question_types`.
    adaptive_mix: bool = False
    related_concepts: List[RelatedConceptContext] = Field(default_factory=list)
    # Language the questions are written in.
    language: Optional[str] = None
    # Language of the prompt's own instructions (defaults to `language`, else English). JSON shape is the same.
    prompt_language: Optional[Literal["en", "zh-Hant"]] = None
    difficulty: Optional[QuestionDifficulty] = None
    difficulties: List[QuestionDifficulty] = Field(default_factory=list)
    avoid_duplicates: bool = True


class QuizPromptResponse(BaseModel):
    prompt: str


class QuizChatPromptRequest(BaseModel):
    """Prompt Bridge: have an external AI chat quiz the user on one note. Nothing comes back to Mentorion."""
    note_id: int
    count: int = Field(default=5, ge=1, le=50)
    question_types: List[QuestionType] = Field(min_length=1)
    # Empty means any level.
    difficulties: List[QuestionDifficulty] = Field(default_factory=list)
    language: Literal["en", "zh-Hant"] = "zh-Hant"


class QuizParseRequest(BaseModel):
    """Prompt Bridge: parse an external LLM reply (JSON, optionally inside ```json fences).

    `save=false` only validates (preview); `save=true` appends to the note's question bank.
    """
    note_id: Optional[int] = None
    text: str
    save: bool = False
    standalone: bool = False
    # Own tags; ignored while the question is linked to a note.
    tags: Optional[TagList] = None


class QuizParseIssue(BaseModel):
    index: Optional[int] = None  # 1-based question number; None = whole reply
    field: str = ""
    message: str


class QuizParseResponse(BaseModel):
    questions: List[QuizQuestionItem]
    added: int = 0
    skipped: int = 0


class UnlinkedReassignRequest(BaseModel):
    question_ids: List[str] = Field(..., min_length=1)
    target_note_id: int


class UnlinkedDeleteRequest(BaseModel):
    question_ids: List[str] = Field(..., min_length=1)


class QuizPoolRequest(BaseModel):
    note_ids: List[int] = Field(default_factory=list)
    include_unlinked: bool = False
    # Matches questions with any of these tags ("__untagged__" = no tags).
    tags: List[str] = Field(default_factory=list)
    # When non-empty, the pool is exactly these questions (Question Bank "practice selected").
    question_ids: List[str] = Field(default_factory=list)


class QuestionLinksUpdateRequest(BaseModel):
    note_ids: List[int] = Field(default_factory=list)
    # Own tags; ignored while the question is linked to a note.
    tags: Optional[TagList] = None


class QuestionPayloadBase(BaseModel):
    type: str
    prompt: str
    options: Optional[List[str]] = None
    answer: Optional[Any] = None
    answers: Optional[List[str]] = None
    blanks: Optional[List[str]] = None
    rubric: Optional[List[str]] = None
    reference_points: Optional[List[str]] = None
    explanation: Optional[str] = None
    bloom_level: Optional[str] = None
    difficulty: Optional[QuestionDifficulty] = None
    # Same shape as BaseQuizQuestion.variables (dict keyed by name, or a list with `name`).
    variables: Annotated[Optional[Dict[str, QuestionVariable]], BeforeValidator(_variables_from_list)] = None


class ManualQuestionRequest(QuestionPayloadBase):
    note_id: Optional[int] = None
    note_ids: List[int] = Field(default_factory=list)
    # Own tags; ignored while the question is linked to a note.
    tags: Optional[TagList] = None


class QuestionAttemptRequest(BaseModel):
    note_id: Optional[int] = None
    question_id: str = Field(..., min_length=1)
    difficulty_stars: Optional[QuestionDifficulty] = None
    is_correct: Optional[bool] = None
    # Four-level grade (1 忘了, 2 困難, 3 記得, 4 簡單); overrides is_correct (right = 3, wrong = 1) for scheduling.
    mastery_rating: Optional[int] = Field(default=None, ge=1, le=4)
    mode: str = "quiz"
    update_only: bool = False


class BatchQuestionAttemptsRequest(BaseModel):
    items: List[QuestionAttemptRequest] = Field(default_factory=list)


class FillInBlankAcceptRequest(BaseModel):
    user_blanks: List[str] = Field(..., min_length=1)


class QuestionExplainRequest(BaseModel):
    """Build an AI explanation prompt or directly explain an answered quiz question."""
    note_id: Optional[int] = None
    title: str
    content: str = ""
    question_type: QuestionType
    prompt: str = Field(..., min_length=1)
    options: List[str] = Field(default_factory=list)
    correct_answer: str = ""
    user_answer: str = ""
    is_correct: Optional[bool] = None
    existing_explanation: str = ""
    followup_question: str = ""
    language: Optional[str] = "zh-Hant"


class QuestionExplainPromptResponse(BaseModel):
    prompt: str


class QuestionExplainResponse(BaseModel):
    explanation: str



# ---------------------------------------------------------------------------
# Question Bank (note-independent management)
# ---------------------------------------------------------------------------

QuestionBankLinkFilter = Literal["all", "linked", "unlinked"]
QuestionBankMasteryFilter = Literal["all", "unseen", "weak", "fair", "mastered", "learned"]
QuestionBankSort = Literal["newest", "oldest", "mastery_asc", "mastery_desc"]
QuestionBankStatusFilter = Literal["all", "active", "archived"]


class QuestionBankLinkedNote(BaseModel):
    id: int
    title: str
    tags: List[str] = Field(default_factory=list)


class QuestionBankEntry(BaseModel):
    question: QuizQuestionItem
    linked_notes: List[QuestionBankLinkedNote] = Field(default_factory=list)
    mastery_score: Optional[int] = None
    attempts: int = 0
    correct_count: int = 0
    last_practiced_at: Optional[str] = None
    next_review_date: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class QuestionBankFacetCount(BaseModel):
    value: str
    count: int


class QuestionBankNoteFacet(BaseModel):
    id: int
    title: str
    count: int


class QuestionBankFacets(BaseModel):
    # A question counts once per tag; "__untagged__" counts questions without tags.
    tags: List[QuestionBankFacetCount] = Field(default_factory=list)
    notes: List[QuestionBankNoteFacet] = Field(default_factory=list)
    types: List[QuestionBankFacetCount] = Field(default_factory=list)
    unlinked_count: int = 0
    archived_count: int = 0


class QuestionBankListResponse(BaseModel):
    total: int
    count: int
    items: List[QuestionBankEntry]
    facets: QuestionBankFacets


class QuestionContentUpdateRequest(QuestionPayloadBase):
    # Own tags; ignored while the question is linked to a note.
    tags: Optional[TagList] = None


class QuestionBatchUpdateRequest(BaseModel):
    question_ids: List[str] = Field(..., min_length=1)
    # Own tags; ignored while the question is linked to a note.
    tags: Optional[TagList] = None
    note_ids: Optional[List[int]] = None
    link_mode: Literal["set", "add", "remove"] = "set"

    @model_validator(mode="after")
    def require_change(self) -> "QuestionBatchUpdateRequest":
        if self.note_ids is None and self.tags is None:
            raise ValueError("Provide tags and/or note_ids to update")
        return self


class QuestionStatusUpdateRequest(BaseModel):
    question_ids: List[str] = Field(..., min_length=1)
    status: ReviewStatus


class QuestionBatchDeleteRequest(BaseModel):
    question_ids: List[str] = Field(..., min_length=1)


class QuestionBatchResponse(BaseModel):
    ok: bool = True
    # Tag updates skip linked questions: they show their owner note's tags.
    tags_skipped_count: int = 0
    updated_count: int = 0
    deleted_count: int = 0
