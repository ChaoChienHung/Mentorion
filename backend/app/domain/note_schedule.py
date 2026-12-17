"""Task-level (note) review schedule: Pattern A (2^n), Pattern B (3^n) and Pattern C (FSRS-5).

Grades are four-level: 1 忘了, 2 困難, 3 記得, 4 簡單. Every interval is capped at 180 days and nothing
graduates: a note at the cap keeps a revision every 180 days (已熟練 is the 0-6 mastery label only).
Contract: `docs/specs/review-mode-spec.md` §2.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Optional

from . import fsrs

MAX_INTERVAL_DAYS = fsrs.MAX_INTERVAL_DAYS
PATTERN_BASES: dict[str, int] = {"A": 2, "B": 3}


def _max_level(base: int) -> int:
    """Smallest step n whose base^n reaches the cap (A: 8, B: 5); higher steps would change nothing."""
    n = 0
    while base**n < MAX_INTERVAL_DAYS:
        n += 1
    return n


@dataclass(frozen=True)
class NoteSchedule:
    repetitions: int
    interval_days: int
    stability: Optional[float]
    difficulty: Optional[float]


def note_memory(
    stability: Optional[float],
    difficulty: Optional[float],
    interval_days: Optional[int],
    ease_factor: Optional[float],
) -> Optional[fsrs.Memory]:
    """Stored FSRS state, else legacy SM-2 progress converted (interval, ease), else None (never graded)."""
    if stability is not None and difficulty is not None:
        return fsrs.Memory(float(stability), float(difficulty))
    if int(interval_days or 0) > 0:
        return fsrs.memory_from_sm2(int(interval_days or 0), float(ease_factor or 2.5))
    return None


def advance_note_schedule(
    pattern: str,
    *,
    repetitions: int,
    interval_days: int,
    stability: Optional[float],
    difficulty: Optional[float],
    ease_factor: Optional[float],
    grade: int,
    elapsed_days: int,
) -> NoteSchedule:
    """Next schedule after one graded review (`elapsed_days` = calendar days since the last review)."""
    grade = fsrs.clamp_grade(grade)
    reps = max(0, int(repetitions or 0))
    iv = int(interval_days or 0)

    base = PATTERN_BASES.get(pattern)
    if base is not None:
        if iv == 0:
            next_n = 0
        elif grade == fsrs.GRADE_AGAIN:
            next_n = max(0, reps - 1)
        elif grade == fsrs.GRADE_HARD:
            next_n = reps
        else:
            next_n = reps + 1
        next_n = min(next_n, _max_level(base))
        return NoteSchedule(
            repetitions=next_n,
            interval_days=min(MAX_INTERVAL_DAYS, base**next_n),
            stability=stability,
            difficulty=difficulty,
        )

    memory = fsrs.review(note_memory(stability, difficulty, iv, ease_factor), max(0, elapsed_days), grade)
    return NoteSchedule(
        repetitions=reps + 1,
        interval_days=fsrs.interval_days(memory.stability),
        stability=memory.stability,
        difficulty=memory.difficulty,
    )


def elapsed_days_since(last_reviewed_at: Optional[str], review_day: str, fallback: int = 0) -> int:
    """Calendar days between the last review and `review_day` (`YYYY-MM-DD`); `fallback` when unknown."""
    try:
        today = date.fromisoformat(review_day[:10])
        last = date.fromisoformat(str(last_reviewed_at)[:10]) if last_reviewed_at else None
    except ValueError:
        return fallback
    if last is None:
        return fallback
    return max(0, (today - last).days)


def note_mastery_level(
    pattern: Optional[str],
    stability: Optional[float],
    difficulty: Optional[float],
    interval_days: Optional[int],
    ease_factor: Optional[float],
) -> int:
    """0-6 label (6 = 已熟練). Pattern C reads FSRS stability; A/B treat the current interval as stability."""
    if pattern in PATTERN_BASES:
        iv = int(interval_days or 0)
        return fsrs.mastery_level(fsrs.Memory(float(iv), 5.0)) if iv > 0 else 0
    return fsrs.mastery_level(note_memory(stability, difficulty, interval_days, ease_factor))
