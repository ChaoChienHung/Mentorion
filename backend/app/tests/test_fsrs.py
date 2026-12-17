"""FSRS-5 Python port checked against the vectors shared with Noema (`fixtures/fsrs-vectors.json`)."""

import json
from pathlib import Path

import pytest

from backend.app.domain import fsrs

VECTORS = json.loads((Path(__file__).parent / "fixtures" / "fsrs-vectors.json").read_text(encoding="utf-8"))
TOL = 1e-4


def test_constants_match_vectors():
    assert list(fsrs.DEFAULT_WEIGHTS) == VECTORS["weights"]
    assert fsrs.DESIRED_RETENTION == VECTORS["desiredRetention"]
    assert fsrs.MAX_INTERVAL_DAYS == VECTORS["maxIntervalDays"]


@pytest.mark.parametrize("seq", VECTORS["sequences"], ids=[s["name"] for s in VECTORS["sequences"]])
def test_sequences(seq):
    memory = None
    for i, step in enumerate(seq["steps"]):
        memory = fsrs.review(memory, step["elapsedDays"], step["grade"])
        assert abs(memory.stability - step["stability"]) <= TOL, (i, memory)
        assert abs(memory.difficulty - step["difficulty"]) <= TOL, (i, memory)
        assert fsrs.interval_days(memory.stability) == step["intervalDays"], (i, memory)
        assert fsrs.mastery_level(memory) == step["mastery"], (i, memory)


@pytest.mark.parametrize("case", VECTORS["retrievability"])
def test_retrievability(case):
    assert abs(fsrs.retrievability(case["elapsedDays"], case["stability"]) - case["value"]) <= TOL


@pytest.mark.parametrize("case", VECTORS["fromSm2"])
def test_from_sm2(case):
    m = fsrs.memory_from_sm2(case["intervalDays"], case["easeFactor"])
    assert abs(m.stability - case["stability"]) <= TOL
    assert abs(m.difficulty - case["difficulty"]) <= TOL


def test_mastery_unrated_and_rounding():
    assert fsrs.mastery_level(None) == 0
    assert fsrs.round4(1.23456) == 1.2346
    assert fsrs.interval_days(2.6) == 3
    assert fsrs.interval_days(0.01) == 1
    assert fsrs.interval_days(10_000) == 180


def test_grade_from_sm2():
    assert [fsrs.grade_from_sm2(s) for s in range(6)] == [1, 1, 2, 2, 3, 4]
