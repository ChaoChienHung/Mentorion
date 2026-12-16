"""Pure Daily Study Mode computation (no DB / API imports)."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Mapping, Optional, Tuple

from ..schemas.daily_mode import (
    DAILY_NEW_POINTS,
    DAILY_PRACTICE_MIN_QUESTIONS,
    DAILY_PRACTICE_POINTS,
    DailyModeDay,
    DailyModeSettings,
    DailyModeStatus,
)


def daily_mode_points_for_completion(task_type: str, questions_answered: int = 0) -> int:
    """Elective/advancement credit points contributed by one StudyCompletion row.

    - ``new`` task -> +2 pt
    - ``practice`` session with ``questions_answered >= 25`` -> +1 pt
    - ``revision`` and short ``practice`` (< 25 questions) -> 0 pt (Core/Maintenance credit)
    """
    if task_type == "new":
        return DAILY_NEW_POINTS
    if task_type == "practice" and int(questions_answered or 0) >= DAILY_PRACTICE_MIN_QUESTIONS:
        return DAILY_PRACTICE_POINTS
    return 0


def counting_window(settings: DailyModeSettings, today: date) -> Optional[Tuple[date, date]]:
    """Inclusive date range whose completed elective credits matter, or None."""
    if not settings.enabled or today < settings.start_date:
        return None
    last = today if settings.end_date is None else min(today, settings.end_date)
    return settings.start_date, last


def compute_daily_mode_status(
    settings: DailyModeSettings,
    completed_points_by_date: Mapping[date, int],
    today: date,
    *,
    today_new_count: int = 0,
    today_qualifying_practice_count: int = 0,
) -> DailyModeStatus:
    """Build today's progress and per-day debt (in elective credit points).

    ``completed_points_by_date`` maps a completion's ``scheduled_date`` to total
    earned Daily Mode points on that day. Days before ``start_date`` and after
    ``end_date`` are ignored; today is never debt (it is still in progress).
    """
    if not settings.enabled:
        return DailyModeStatus(settings=settings, today=today, phase="off")
    if today < settings.start_date:
        return DailyModeStatus(settings=settings, today=today, phase="upcoming")

    target = settings.daily_target
    ended = settings.end_date is not None and today > settings.end_date
    last_past_day = settings.end_date if ended else today - timedelta(days=1)

    debt_days: list[DailyModeDay] = []
    debt = 0
    completed_in_range = 0
    day = settings.start_date
    while day <= last_past_day:
        done = int(completed_points_by_date.get(day, 0))
        completed_in_range += done
        shortfall = max(0, target - done)
        if shortfall:
            debt += shortfall
            debt_days.append(
                DailyModeDay(date=day, completed=done, target=target, shortfall=shortfall)
            )
        day += timedelta(days=1)

    if ended:
        return DailyModeStatus(
            settings=settings,
            today=today,
            phase="ended",
            debt=debt,
            debt_days=debt_days,
            completed_in_range=completed_in_range,
        )

    today_done = int(completed_points_by_date.get(today, 0))
    return DailyModeStatus(
        settings=settings,
        today=today,
        phase="active",
        today_completed=today_done,
        today_target=target,
        today_remaining=max(0, target - today_done),
        today_new_count=today_new_count,
        today_qualifying_practice_count=today_qualifying_practice_count,
        debt=debt,
        debt_days=debt_days,
        completed_in_range=completed_in_range + today_done,
    )
