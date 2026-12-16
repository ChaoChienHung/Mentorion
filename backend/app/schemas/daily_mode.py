"""Daily Study Mode (每日學習模式) schemas.

The mode tracks elective/advancement credits (選修／推進學分) while it is on:
every day from ``start_date`` to ``end_date`` (open-ended when ``None``) expects
``daily_target`` points (default 10 pt).
- Completed ``new`` task: +2 pt
- Completed ``practice`` session with ``questions_answered >= 25``: +1 pt
- Revisions and short practice (< 25 questions) belong to Core/Maintenance credits
  (必修／鞏固學分) and never count toward Daily Study Mode.

A completion counts toward its ``scheduled_date`` day. Each past day's shortfall
is debt (in points); extra work on one day does not offset another day, but a
past day can be filled by scheduling/logging qualifying work on that date.
"""

from __future__ import annotations

from datetime import date
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

DEFAULT_DAILY_TARGET = 10
DAILY_NEW_POINTS = 2
DAILY_PRACTICE_POINTS = 1
DAILY_PRACTICE_MIN_QUESTIONS = 25

DailyModePhase = Literal["off", "upcoming", "active", "ended"]


class DailyModeSettings(BaseModel):
    enabled: bool = False
    start_date: date
    end_date: Optional[date] = None
    daily_target: int = Field(default=DEFAULT_DAILY_TARGET, ge=1, le=200)

    @model_validator(mode="after")
    def _end_not_before_start(self) -> "DailyModeSettings":
        if self.end_date is not None and self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        return self


class DailyModeDay(BaseModel):
    date: date
    completed: int
    target: int
    shortfall: int


class DailyModeStatus(BaseModel):
    settings: DailyModeSettings
    today: date
    phase: DailyModePhase
    today_completed: int = 0
    today_target: int = 0
    today_remaining: int = 0
    today_new_count: int = 0
    today_qualifying_practice_count: int = 0
    debt: int = 0
    debt_days: List[DailyModeDay] = Field(default_factory=list)
    completed_in_range: int = 0
    new_points: int = DAILY_NEW_POINTS
    practice_points: int = DAILY_PRACTICE_POINTS
    practice_min_questions: int = DAILY_PRACTICE_MIN_QUESTIONS
