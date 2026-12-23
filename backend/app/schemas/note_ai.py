from __future__ import annotations

from typing import List, Literal, Optional
from pydantic import BaseModel, Field

from .quiz import QuestionDifficulty, QuestionType, QuizQuestionItem
from .tags import TagList


class LibraryNoteCreate(BaseModel):
    title: str
    content: str = ""
    tags: TagList = Field(default_factory=list)
    questions: List[QuizQuestionItem] = Field(default_factory=list)


class NoteAiPromptRequest(BaseModel):
    """Prompt Bridge: build a copyable note-structuring prompt for any external LLM."""

    source_material: str = ""
    title_hint: Optional[str] = None
    tags_hint: TagList = Field(default_factory=list)
    include_questions: bool = False
    question_count: int = Field(default=5, ge=1, le=100)
    question_types: List[QuestionType] = Field(
        default_factory=lambda: ["mcq", "short_answer"],
        min_length=1,
    )
    difficulty: Optional[QuestionDifficulty] = None
    difficulties: List[QuestionDifficulty] = Field(default_factory=list)
    language: Optional[str] = "zh-Hant"
    question_language: Optional[str] = None
    prompt_language: Optional[Literal["en", "zh-Hant"]] = None
    custom_instructions: Optional[str] = None
    fact_check: bool = True  # Instruct the external LLM to verify the source (web search when unsure) before synthesizing.


class NoteAiPromptResponse(BaseModel):
    prompt: str


class NoteAiGenerateRequest(BaseModel):
    """Direct LLM API call to structure raw material into a library note (+ optional questions)."""

    source_material: str
    title_hint: Optional[str] = None
    tags_hint: TagList = Field(default_factory=list)
    include_questions: bool = False
    question_count: int = Field(default=5, ge=1, le=50)
    question_types: List[QuestionType] = Field(
        default_factory=lambda: ["mcq", "short_answer"],
        min_length=1,
    )
    difficulty: Optional[QuestionDifficulty] = None
    difficulties: List[QuestionDifficulty] = Field(default_factory=list)
    language: Optional[str] = "zh-Hant"
    question_language: Optional[str] = None
    custom_instructions: Optional[str] = None
    fact_check: bool = True  # Two-stage: grounded web fact-check (if provider supports it) -> structuring call.


class NoteAiParseRequest(BaseModel):
    """Prompt Bridge: parse an external LLM's structured note reply (+ optional questions)."""

    text: str
    fallback_title: Optional[str] = None
    fallback_tags: TagList = Field(default_factory=list)


class NoteAiStructuredResult(BaseModel):
    title: str = Field(..., min_length=1)
    tags: TagList = Field(default_factory=list)
    content: str = Field(..., min_length=1)
    questions: List[QuizQuestionItem] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
