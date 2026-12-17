"""Per-question mastery scale and cooldown schedule (single source of truth; the frontend only compares dates).

Mastery runs `0..MAX_MASTERY_SCORE` (6 = 已熟練 / learned). After its last practice a question sits out
of the default quiz pool for a cooldown that depends only on its score: `0 -> 1 -> 3 -> 10 -> 30 -> 90 -> 180`
days for scores `0..6`. A learned question stays in rotation at the fixed 180-day cooldown (it never
graduates out like a note's task schedule). A wrong answer lowers the score, and with it the cooldown.
Contract: `docs/specs/review-mode-spec.md` §3.3.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Optional

MAX_MASTERY_SCORE = 6

MASTERY_COOLDOWN_DAYS: dict[int, int] = {0: 0, 1: 1, 2: 3, 3: 10, 4: 30, 5: 90, 6: 180}


def clamp_mastery_score(score: Optional[int]) -> int:
    return min(MAX_MASTERY_SCORE, max(0, int(score or 0)))


def question_cooldown_days(mastery_score: Optional[int]) -> int:
    """Days a question stays out of the default pool after its last practice."""
    return MASTERY_COOLDOWN_DAYS[clamp_mastery_score(mastery_score)]


def question_next_review_date(last_practiced_at: Optional[str], mastery_score: Optional[int]) -> Optional[str]:
    """`YYYY-MM-DD` the question re-enters the default pool, or None when it is never held back."""
    cooldown = question_cooldown_days(mastery_score)
    if cooldown <= 0 or not last_practiced_at:
        return None
    try:
        last_day = date.fromisoformat(last_practiced_at[:10])
    except ValueError:
        return None
    return (last_day + timedelta(days=cooldown)).isoformat()


def is_question_in_cooldown(next_review_date: Optional[str], today: str) -> bool:
    """True while `today` (`YYYY-MM-DD`) is before the question's next review date."""
    return bool(next_review_date) and str(next_review_date) > today
