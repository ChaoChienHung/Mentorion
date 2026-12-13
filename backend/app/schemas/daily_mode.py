"""Daily Study Mode (每日學習模式) schemas.

The mode is a reminder layer: while it is on, every day from ``start_date`` to
``end_date`` (open-ended when ``None``) expects ``daily_target`` completed
``new`` tasks. A task counts toward its ``scheduled_date`` day; revisions and
practice never count. Each past day's shortfall is debt; extra work on one day
does not offset another day, but a past day can be filled by scheduling new
tasks on that date and completing them.
"""

from __future__ import annotations

from datetime import date
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

DEFAULT_DAILY_TARGET = 5

DailyModePhase = Literal["off", "upcoming", "active", "ended"]


class DailyModeSettings(BaseModel):
    enabled: bool = False
    start_date: date
    end_date: Optional[date] = None
    daily_target: int = Field(default=DEFAULT_DAILY_TARGET, ge=1, le=50)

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
    debt: int = 0
    debt_days: List[DailyModeDay] = Field(default_factory=list)
    completed_in_range: int = 0
