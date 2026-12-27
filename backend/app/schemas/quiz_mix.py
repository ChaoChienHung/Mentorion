"""Adaptive question mix (適性配題): how many of each question type to use, by note mastery."""
from __future__ import annotations

from typing import Annotated, Dict, List, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from .quiz import QuestionType

MASTERY_LEVELS = tuple(range(7))  # 0-6, see domain/fsrs.py `mastery_level`

Percent = Annotated[int, Field(ge=0, le=100, strict=True)]


class QuizMixLevel(BaseModel):
    """Percentages for one mastery level; types left out count as 0."""

    level: int = Field(..., ge=0, le=6)
    weights: Dict[QuestionType, Percent]

    @field_validator("weights")
    @classmethod
    def _sums_to_100(cls, weights: Dict[QuestionType, int]) -> Dict[QuestionType, int]:
        total = sum(weights.values())
        if total == 0:
            raise ValueError("at least one question type must be above 0")
        if total != 100:
            raise ValueError(f"percentages must add up to 100 (got {total})")
        return {qt: w for qt, w in weights.items() if w > 0}


class QuizMixSettingsUpdate(BaseModel):
    # Whether the learner last left the box ticked; omitted = unchanged.
    enabled: Optional[bool] = None
    # All seven levels; omitted = keep the saved percentages.
    levels: Optional[List[QuizMixLevel]] = None

    @model_validator(mode="after")
    def _covers_every_level(self) -> "QuizMixSettingsUpdate":
        if self.levels is not None:
            self.levels = sorted(self.levels, key=lambda lv: lv.level)
            if [lv.level for lv in self.levels] != list(MASTERY_LEVELS):
                raise ValueError("levels must contain each mastery level 0-6 exactly once")
        return self


class QuizMixSettings(BaseModel):
    enabled: bool = False
    levels: List[QuizMixLevel]
    default_levels: List[QuizMixLevel]


class QuizMixCount(BaseModel):
    type: QuestionType
    count: int


class QuizMixDrawRequest(BaseModel):
    """Split a session drawn from existing questions; `available` = how many of each type can be drawn."""

    note_id: int
    count: int = Field(..., ge=1)
    available: Dict[QuestionType, Annotated[int, Field(ge=0)]]


class QuizMixPreview(BaseModel):
    enabled: bool
    mastery_level: int
    # Types with at least one question; counts add up to the requested total.
    items: List[QuizMixCount]
