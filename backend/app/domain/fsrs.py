"""FSRS-5 memory model (Free Spaced Repetition Scheduler). Pure functions: no storage, no dates.

Shared with Noema (`shared/fsrs.ts`); both follow Noema `docs/specs/fsrs-spec.md` and are checked against
the same vectors (`backend/app/tests/fixtures/fsrs-vectors.json`). Change formulas, weights or rounding only
together with the spec, Noema's implementation and the vectors. Contract: `docs/specs/review-mode-spec.md` §2.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Optional

# Grades: 1 忘了 (Again), 2 困難 (Hard), 3 記得 (Good), 4 簡單 (Easy). Right/wrong questions: wrong 1, right 3.
GRADE_AGAIN, GRADE_HARD, GRADE_GOOD, GRADE_EASY = 1, 2, 3, 4
GRADES = (1, 2, 3, 4)

# FSRS-5 default weights (official values trained on large review logs).
DEFAULT_WEIGHTS: tuple[float, ...] = (
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11,
    0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
)
DESIRED_RETENTION = 0.9
# Longest interval (days): items reaching it keep rotating at this interval; nothing graduates.
MAX_INTERVAL_DAYS = 180

DECAY = -0.5
FACTOR = 19 / 81  # 0.9^(1/DECAY) - 1: retrievability is exactly 90% after S days
MIN_STABILITY = 0.01

# Mastery 0-6 from stability: reaching the i-th threshold gives level i+1; 6 = 已熟練 (label only).
MASTERY_THRESHOLDS: tuple[float, ...] = (0, 3, 10, 30, 90, MAX_INTERVAL_DAYS)
MAX_MASTERY_LEVEL = 6


@dataclass(frozen=True)
class Memory:
    stability: float
    difficulty: float


def _round_half_up(x: float) -> int:
    """JavaScript `Math.round` / `floor(x + 0.5)`; Python's `round` is banker's rounding."""
    return math.floor(x + 0.5)


def round4(x: float) -> float:
    """Stored S and D are rounded to 4 decimals so Python and TypeScript stay identical."""
    return _round_half_up(x * 10_000) / 10_000


def _clamp(x: float, lo: float, hi: float) -> float:
    return min(hi, max(lo, x))


def _clamp_difficulty(d: float) -> float:
    return _clamp(d, 1, 10)


def retrievability(elapsed_days: float, stability: float) -> float:
    """Probability of recall after `elapsed_days`."""
    return (1 + FACTOR * max(0.0, elapsed_days) / stability) ** DECAY


def _init_difficulty(grade: int, w: tuple[float, ...]) -> float:
    return w[4] - math.exp(w[5] * (grade - 1)) + 1


def init_memory(grade: int, w: tuple[float, ...] = DEFAULT_WEIGHTS) -> Memory:
    """Memory state after the first grade."""
    return Memory(
        stability=round4(max(MIN_STABILITY, w[grade - 1])),
        difficulty=round4(_clamp_difficulty(_init_difficulty(grade, w))),
    )


def next_memory(memory: Memory, elapsed_days: float, grade: int, w: tuple[float, ...] = DEFAULT_WEIGHTS) -> Memory:
    """Memory state after one more review; `elapsed_days` are calendar days since the last one (< 1 = same day)."""
    s, d = memory.stability, memory.difficulty
    linear = d - w[6] * (grade - 3) * ((10 - d) / 9)
    difficulty = _clamp_difficulty(w[7] * _init_difficulty(4, w) + (1 - w[7]) * linear)

    if elapsed_days < 1:
        stability = s * math.exp(w[17] * (grade - 3 + w[18]))
    else:
        r = retrievability(elapsed_days, s)
        if grade == GRADE_AGAIN:
            forget = w[11] * d ** -w[12] * ((s + 1) ** w[13] - 1) * math.exp(w[14] * (1 - r))
            stability = min(forget, s)
        else:
            hard = w[15] if grade == GRADE_HARD else 1
            easy = w[16] if grade == GRADE_EASY else 1
            stability = s * (1 + math.exp(w[8]) * (11 - d) * s ** -w[9] * (math.exp(w[10] * (1 - r)) - 1) * hard * easy)
    return Memory(stability=round4(max(MIN_STABILITY, stability)), difficulty=round4(difficulty))


def review(memory: Optional[Memory], elapsed_days: float, grade: int) -> Memory:
    """First grade (`memory is None`) or a follow-up review."""
    return init_memory(grade) if memory is None else next_memory(memory, elapsed_days, grade)


def interval_days(
    stability: float,
    retention: float = DESIRED_RETENTION,
    max_interval: int = MAX_INTERVAL_DAYS,
) -> int:
    """Stability -> next interval in whole days, `1..max_interval`."""
    raw = (stability / FACTOR) * (retention ** (1 / DECAY) - 1)
    return int(_clamp(_round_half_up(raw), 1, max_interval))


def mastery_level(memory: Optional[Memory]) -> int:
    """0 = never graded; 1..6 from stability; 6 = 已熟練. Display only: never affects scheduling."""
    if memory is None:
        return 0
    level = 0
    for i, threshold in enumerate(MASTERY_THRESHOLDS):
        if memory.stability >= threshold:
            level = i + 1
    return level


def memory_from_sm2(interval_days_sm2: float, ease_factor: float) -> Memory:
    """Legacy SM-2 progress -> FSRS: current interval as stability, ease 2.5 -> D 5 and 1.3 -> D 10."""
    stability = interval_days_sm2 if interval_days_sm2 > 0 else DEFAULT_WEIGHTS[2]
    return Memory(
        stability=round4(max(MIN_STABILITY, stability)),
        difficulty=round4(_clamp_difficulty(5 + (2.5 - ease_factor) * (5 / 1.2))),
    )


def grade_from_sm2(score: int) -> int:
    """Legacy SM-2 0-5 score (and AI essay quality 0-5) -> four-level grade: 0-1 -> 1, 2-3 -> 2, 4 -> 3, 5 -> 4."""
    s = int(score)
    if s <= 1:
        return GRADE_AGAIN
    if s <= 3:
        return GRADE_HARD
    if s == 4:
        return GRADE_GOOD
    return GRADE_EASY


def clamp_grade(grade: Optional[int], default: int = GRADE_GOOD) -> int:
    if grade is None:
        return default
    return int(_clamp(int(grade), 1, 4))
