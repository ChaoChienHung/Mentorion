"""Per-question FSRS schedule and mastery (single source of truth; the frontend only compares dates).

Every graded attempt runs FSRS-5 (`domain/fsrs.py`) on the question's stored stability / difficulty:
wrong = grade 1, right = grade 3, or an explicit four-level grade (1 忘了 / 2 困難 / 3 記得 / 4 簡單).
`next_review_date` = the practice day + the FSRS interval (1..180 days). `mastery_score` is the 0-6 level
derived from stability (6 = 已熟練, a label only: learned questions keep rotating every 180 days).
Contract: `docs/specs/review-mode-spec.md` §3.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Optional

from . import fsrs

MAX_MASTERY_SCORE = fsrs.MAX_MASTERY_LEVEL

# Legacy fixed cooldown table (mastery score -> days) used only to convert pre-FSRS rows: S = these days, D = 5.
LEGACY_COOLDOWN_DAYS: dict[int, int] = {0: 0, 1: 1, 2: 3, 3: 10, 4: 30, 5: 90, 6: 180}
LEGACY_DIFFICULTY = 5.0


@dataclass(frozen=True)
class QuestionScheduleState:
    stability: float
    difficulty: float
    mastery_score: int
    next_review_date: str


def attempt_grade(is_correct: Optional[bool], rating: Optional[int]) -> Optional[int]:
    """Explicit four-level rating wins; otherwise right = 3, wrong = 1; None when nothing was graded."""
    if rating is not None:
        return fsrs.clamp_grade(rating)
    if is_correct is True:
        return fsrs.GRADE_GOOD
    if is_correct is False:
        return fsrs.GRADE_AGAIN
    return None


def _day(iso: Optional[str]) -> Optional[date]:
    if not iso:
        return None
    try:
        return date.fromisoformat(str(iso)[:10])
    except ValueError:
        return None


def schedule_question(
    stability: Optional[float],
    difficulty: Optional[float],
    last_practiced_at: Optional[str],
    practiced_at: str,
    grade: int,
) -> QuestionScheduleState:
    """New FSRS state after grading the question at `practiced_at` (ISO datetime)."""
    today = _day(practiced_at) or date.today()
    if stability is None or difficulty is None:
        memory = fsrs.init_memory(grade)
    else:
        last = _day(last_practiced_at)
        elapsed = (today - last).days if last else 0
        memory = fsrs.next_memory(fsrs.Memory(float(stability), float(difficulty)), max(0, elapsed), grade)
    return QuestionScheduleState(
        stability=memory.stability,
        difficulty=memory.difficulty,
        mastery_score=fsrs.mastery_level(memory),
        next_review_date=(today + timedelta(days=fsrs.interval_days(memory.stability))).isoformat(),
    )


def legacy_memory(mastery_score: Optional[int]) -> Optional[fsrs.Memory]:
    """Pre-FSRS rows: S = the old cooldown days for the score, D = 5. Score 0 has no memory yet."""
    days = LEGACY_COOLDOWN_DAYS.get(min(MAX_MASTERY_SCORE, max(0, int(mastery_score or 0))), 0)
    if days <= 0:
        return None
    return fsrs.Memory(stability=float(days), difficulty=LEGACY_DIFFICULTY)

