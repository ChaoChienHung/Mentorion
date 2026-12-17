from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class LLMProviderInfo(BaseModel):
    id: str
    name: str
    configured: bool
    model: str
    base_url: Optional[str] = None
    supports_function_calling: bool
    supports_web_search: bool


class LLMCapabilitiesStatus(BaseModel):
    quiz_generation: bool
    essay_grading: bool
    study_mentor: bool
    resource_discovery: bool
    resource_summarize: bool


class LLMLockReasons(BaseModel):
    llm: Optional[str] = None
    resource_discovery: Optional[str] = None


class LLMStatusResponse(BaseModel):
    available: bool
    active_provider: Optional[str] = None
    active_provider_name: Optional[str] = None
    active_model: Optional[str] = None
    providers: List[LLMProviderInfo] = Field(default_factory=list)
    capabilities: LLMCapabilitiesStatus
    lock_reasons: LLMLockReasons


class LLMProviderSwitchRequest(BaseModel):
    provider: str = Field(..., description="'gemini', 'openai', 'anthropic', 'local', or 'auto'")


class LLMModelSaveRequest(BaseModel):
    provider: str = Field(..., description="Provider ID")
    model: str = Field(..., description="Model ID")


class LLMKeySaveRequest(BaseModel):
    provider: str = Field(..., description="'gemini', 'openai', or 'anthropic'")
    api_key: str = Field(..., description="API key string (empty string clears the key)")


class LLMLocalConfigRequest(BaseModel):
    base_url: str = Field(..., description="OpenAI-compatible Local LLM base URL (empty string clears)")
    model: Optional[str] = Field(default=None, description="Optional local model ID (e.g. qwen2.5:7b)")
    api_key: Optional[str] = Field(default=None, description="Optional bearer token if local proxy requires one")


ResourceSourceType = Literal["paper", "docs", "video", "blog", "web"]


class DiscoveredResourceItem(BaseModel):
    title: str
    url: str
    source_type: ResourceSourceType = "web"
    relevance_note: str = ""


class ResourceDiscoverRequest(BaseModel):
    note_id: Optional[int] = None
    topic: Optional[str] = None
    query: str = ""
    max_results: int = Field(default=5, ge=1, le=10)


class ResourceDiscoverResponse(BaseModel):
    synthesis: str
    resources: List[DiscoveredResourceItem] = Field(default_factory=list)
    provider: str
    model: str


class NoteResourceCreate(BaseModel):
    note_id: Optional[int] = None
    topic: Optional[str] = None
    title: str = Field(..., min_length=1)
    url: str = Field(..., min_length=4)
    source_type: ResourceSourceType = "web"
    relevance_note: str = ""
    summary: Optional[str] = None


class NoteResourceResponse(BaseModel):
    id: int
    note_id: Optional[int] = None
    topic: Optional[str] = None
    title: str
    url: str
    source_type: str
    relevance_note: str
    summary: Optional[str] = None
    created_at: str


class CrossSourceQuizRequest(BaseModel):
    note_id: int
    resource_ids: List[int] = Field(default_factory=list)
    count: int = Field(default=3, ge=1, le=8)


class VaultStatusResponse(BaseModel):
    vault_dir: str
    is_custom_vault: bool
    db_path: str
    question_bank_path: str
    library_dir: str
    note_count: int
    question_count: int
    resource_count: int
    is_git_repo: bool
    git_dirty: Optional[bool] = None


class ExternalReviewRecordRequest(BaseModel):
    source_doc_id: str = Field(..., min_length=1)
    file_path: Optional[str] = None
    # "fsrs" (default) and the legacy alias "sm2" grade with the note's pattern; "custom_date" sets the date.
    mode: Literal["fsrs", "sm2", "custom_date"] = "fsrs"
    # Legacy SM-2 0-5 score, converted to a four-level grade (0-1 -> 1, 2-3 -> 2, 4 -> 3, 5 -> 4).
    rating: int = Field(default=4, ge=0, le=5)
    # Four-level grade (1 忘了, 2 困難, 3 記得, 4 簡單); wins over `rating` when given.
    grade: Optional[int] = Field(default=None, ge=1, le=4)
    next_review_date: Optional[str] = None
    anchor_option: Literal["A", "B"] = "B"
    actual_date: Optional[str] = None


class ExternalReviewRecordResponse(BaseModel):
    ok: bool = True
    scheduled: bool
    note_id: Optional[int] = None
    source_doc_id: str
    mode: Literal["fsrs", "sm2", "custom_date", "practice"]
    rating: int
    grade: Optional[int] = None
    last_reviewed_at: str
    next_review_date: Optional[str] = None
    interval_days: Optional[int] = None
    ease_factor: Optional[float] = None  # legacy SM-2 value, no longer used for scheduling
    repetitions: Optional[int] = None
    stability: Optional[float] = None
    difficulty: Optional[float] = None
    mastery_level: Optional[int] = None
    graduated: bool = False  # always false: nothing graduates under FSRS (kept for older callers)


class TrackedSourceItem(BaseModel):
    note_id: int
    source_doc_id: Optional[str] = None
    file_path: Optional[str] = None
    has_pending_task: bool
    next_review_date: Optional[str] = None
