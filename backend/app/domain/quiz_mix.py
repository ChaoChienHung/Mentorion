"""Adaptive question mix: mastery level -> percentages -> whole question counts (pure functions).

Choice questions can be guessed or solved by elimination, so low levels lean on recognition types and
higher levels on types where the learner produces the answer.
"""
from __future__ import annotations

from typing import Dict, List, Mapping, Optional, Sequence, get_args

from ..schemas.quiz import QuestionType
from ..schemas.quiz_mix import QuizMixLevel

# Fixed order (as declared in the schema) so ties always resolve the same way.
QUESTION_TYPE_ORDER: Sequence[QuestionType] = get_args(QuestionType)

DEFAULT_MIX: Dict[int, Dict[QuestionType, int]] = {
    0: {"mcq": 50, "multi_select": 10, "true_false": 20, "fill_in_blank": 20},
    1: {"mcq": 40, "multi_select": 15, "true_false": 15, "fill_in_blank": 20, "short_answer": 10},
    2: {"mcq": 30, "multi_select": 15, "true_false": 10, "fill_in_blank": 25, "short_answer": 20},
    3: {"mcq": 20, "multi_select": 10, "true_false": 5, "fill_in_blank": 30, "short_answer": 25, "open": 5, "short_essay": 5},
    4: {"mcq": 15, "multi_select": 5, "fill_in_blank": 30, "short_answer": 30, "open": 10, "short_essay": 10},
    5: {"mcq": 10, "fill_in_blank": 25, "short_answer": 35, "open": 15, "short_essay": 15},
    6: {"mcq": 5, "fill_in_blank": 20, "short_answer": 35, "open": 20, "short_essay": 15, "essay": 5},
}


def default_levels() -> List[QuizMixLevel]:
    return [QuizMixLevel(level=level, weights=dict(weights)) for level, weights in DEFAULT_MIX.items()]


def allocate_counts(weights: Mapping[QuestionType, int], total: int) -> Dict[QuestionType, int]:
    """Split `total` questions by weight (largest remainder method); the counts always add up to `total`.

    Each type first gets its share rounded down; leftover questions go to the largest remainders, ties to
    the heavier type, then schema order. Types with 0 questions are left out. Integer math only.
    """
    if total < 1:
        raise ValueError("total must be at least 1")
    active = [(qt, weights.get(qt, 0)) for qt in QUESTION_TYPE_ORDER if weights.get(qt, 0) > 0]
    weight_sum = sum(w for _, w in active)
    if weight_sum == 0:
        raise ValueError("at least one weight must be above 0")
    counts = {qt: total * w // weight_sum for qt, w in active}
    leftover = total - sum(counts.values())
    by_remainder = sorted(active, key=lambda item: (-(total * item[1] % weight_sum), -item[1]))
    for qt, _ in by_remainder[:leftover]:
        counts[qt] += 1
    return {qt: n for qt, n in counts.items() if n > 0}


def draw_counts(
    weights: Mapping[QuestionType, int], total: int, available: Mapping[QuestionType, int]
) -> Dict[QuestionType, int]:
    """Like `allocate_counts`, for drawing from a bank that may be short of some types.

    What a type cannot supply goes to the other weighted types by weight, then to types with weight 0 by
    how many they have. The counts add up to `total`, or to everything available when that is less.
    """
    left = {qt: available.get(qt, 0) for qt in QUESTION_TYPE_ORDER if available.get(qt, 0) > 0}
    remaining = min(total, sum(left.values()))
    counts: Dict[QuestionType, int] = {}
    unweighted = {qt: n for qt, n in left.items() if weights.get(qt, 0) <= 0}
    for shares in (weights, unweighted):
        while remaining > 0:
            open_shares = {qt: shares.get(qt, 0) for qt, n in left.items() if n > 0 and shares.get(qt, 0) > 0}
            if not open_shares:
                break
            for qt, n in allocate_counts(open_shares, remaining).items():
                take = min(n, left[qt])
                counts[qt] = counts.get(qt, 0) + take
                left[qt] -= take
                remaining -= take
    return {qt: counts[qt] for qt in QUESTION_TYPE_ORDER if counts.get(qt)}


def level_weights(level: int, levels: Optional[Sequence[QuizMixLevel]] = None) -> Dict[QuestionType, int]:
    """Percentages for a 0-6 mastery level, from the user's `levels` or the defaults."""
    clamped = max(0, min(6, int(level)))
    return {lv.level: lv.weights for lv in (levels or default_levels())}[clamped]


def mix_counts(
    level: int, total: int, levels: Optional[Sequence[QuizMixLevel]] = None
) -> Dict[QuestionType, int]:
    """Question counts to generate for a 0-6 mastery level."""
    return allocate_counts(level_weights(level, levels), total)
