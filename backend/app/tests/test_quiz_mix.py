"""Adaptive question mix: percentages -> counts, saved settings, and every generation track using them."""
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.api.v1.dependencies import limiter
from backend.app.api.v1.routers import quiz as quiz_router
from backend.app.db.base import Base
from backend.app.db.dependency import get_db
from backend.app.db.models import Note as DBNote, QuizMixSettings as DBQuizMixSettings
from backend.app.domain.quiz_engine import build_bridge_prompt, validate_questions
from backend.app.domain.quiz_mix import DEFAULT_MIX, allocate_counts, default_levels, draw_counts, mix_counts
from backend.app.main import app
from backend.app.schemas.quiz_mix import QuizMixLevel, QuizMixSettingsUpdate

RECOGNITION = {"mcq", "multi_select", "true_false"}


def test_counts_always_add_up_for_every_level_and_total():
    for level, weights in DEFAULT_MIX.items():
        for total in range(1, 101):
            counts = mix_counts(level, total)
            assert sum(counts.values()) == total
            assert all(n > 0 for n in counts.values())
            # Never more than one question away from the exact share.
            for qt, w in weights.items():
                assert abs(counts.get(qt, 0) - total * w / 100) < 1


def test_allocate_rounding_and_ties():
    # 1.5 / 0.9 / 0.6 -> floors 1 / 0 / 0, leftovers to 0.9 then 0.6
    assert allocate_counts({"mcq": 50, "short_answer": 30, "essay": 20}, 3) == {"mcq": 1, "short_answer": 1, "essay": 1}
    # Equal remainder and weight: schema order (mcq before short_answer), whatever the dict order.
    assert allocate_counts({"short_answer": 50, "mcq": 50}, 1) == {"mcq": 1}
    # Equal remainder (0.5 each), different weight: the heavier type wins.
    assert allocate_counts({"mcq": 25, "short_answer": 75}, 2) == {"short_answer": 2}
    assert allocate_counts({"mcq": 0, "essay": 100}, 4) == {"essay": 4}
    # Weights need not sum to 100.
    assert allocate_counts({"mcq": 1, "essay": 1}, 4) == {"mcq": 2, "essay": 2}


def test_allocate_rejects_impossible_input():
    with pytest.raises(ValueError):
        allocate_counts({"mcq": 0}, 3)
    with pytest.raises(ValueError):
        allocate_counts({"mcq": 100}, 0)


def test_draw_fills_shortages_and_keeps_the_total():
    # Enough of everything: same as generating.
    plenty = {qt: 50 for qt in DEFAULT_MIX[4]}
    assert draw_counts(DEFAULT_MIX[4], 10, plenty) == mix_counts(4, 10)
    # 2 essays short -> the shortage goes to the other weighted type, not to unweighted true_false.
    assert draw_counts({"mcq": 50, "essay": 50}, 8, {"mcq": 9, "essay": 2, "true_false": 9}) == {"mcq": 6, "essay": 2}
    # Weighted types run out -> the rest comes from what the bank has.
    assert draw_counts({"essay": 100}, 5, {"mcq": 4, "essay": 1}) == {"mcq": 4, "essay": 1}
    # Asking for more than the bank has returns everything; an empty bank returns nothing.
    assert draw_counts({"essay": 100}, 9, {"mcq": 2, "essay": 1}) == {"mcq": 2, "essay": 1}
    assert draw_counts({"essay": 100}, 9, {}) == {}
    for level, weights in DEFAULT_MIX.items():
        for total in range(1, 40):
            available = {"mcq": 7, "true_false": 3, "short_answer": 4, "essay": 6}
            counts = draw_counts(weights, total, available)
            assert sum(counts.values()) == min(total, 20)
            assert all(n <= available[qt] for qt, n in counts.items())


def test_defaults_shift_from_recognition_to_production():
    assert [lv.level for lv in default_levels()] == list(range(7))  # also validates each sums to 100
    shares = [sum(w for qt, w in DEFAULT_MIX[level].items() if qt in RECOGNITION) for level in range(7)]
    assert shares == sorted(shares, reverse=True) and len(set(shares)) == 7
    assert shares[0] >= 80 and shares[6] <= 5


@pytest.mark.parametrize(
    "weights", [{}, {"mcq": 0}, {"mcq": 60, "essay": 30}, {"mcq": 120}, {"mcq": 110, "essay": -10}, {"mcq": 50.5, "essay": 49.5}, {"rewrite": 100}]
)
def test_level_validation(weights):
    with pytest.raises(ValidationError):
        QuizMixLevel(level=0, weights=weights)


def test_settings_need_each_level_once():
    levels = default_levels()
    for bad in ([], levels[:6], levels + [levels[0]]):
        with pytest.raises(ValidationError):
            QuizMixSettingsUpdate(enabled=True, levels=bad)


def test_prompt_states_counts_only_when_given():
    base = build_bridge_prompt("T", "C", 3, ["mcq", "essay"], language="zh-Hant")
    assert "各題型的題數" not in base
    mixed = build_bridge_prompt("T", "C", 3, ["mcq", "essay"], language="zh-Hant", type_counts={"mcq": 2, "essay": 1})
    assert "各題型的題數（必須完全照做，共 3 題）：mcq × 2, essay × 1。\n" in mixed
    en = build_bridge_prompt("T", "C", 3, ["mcq", "essay"], language="en", type_counts={"mcq": 2, "essay": 1})
    assert "follow exactly, 3 in total): mcq × 2, essay × 1." in en


@pytest.fixture()
def ctx(monkeypatch):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)
    db = session()
    common = dict(content="body", tags=[], created_at="2026-01-01", first_date="2026-01-01")
    # Pattern A reads the interval as stability: 0 -> level 0, 180 -> level 6.
    db.add(DBNote(id=1, title="New", pattern="A", interval_days=0, **common))
    db.add(DBNote(id=2, title="Known", pattern="A", interval_days=180, **common))
    db.commit()

    def override():
        s = session()
        try:
            yield s
        finally:
            s.close()

    calls = []

    def fake_generate(**kwargs):
        calls.append(kwargs)
        return validate_questions([{"type": "true_false", "prompt": f"Q{len(calls)}?", "answer": True}], "llm")

    monkeypatch.setattr(quiz_router, "generate_questions_via_function_calling", fake_generate)
    app.dependency_overrides[get_db] = override
    limiter.store.clear()
    try:
        yield TestClient(app), db, calls
    finally:
        app.dependency_overrides.clear()
        db.close()


def _body(note_id, **extra):
    return {"note_id": note_id, "title": "T", "content": "body", "count": 5, "question_types": ["essay"], "avoid_duplicates": False, **extra}


def test_off_by_default_and_opt_in_only(ctx):
    client, _, calls = ctx
    assert client.get("/api/quiz/adaptive-mix").json()["enabled"] is False
    plain = client.post("/api/quiz/prompt", json=_body(1)).json()["prompt"]
    assert client.post("/api/quiz/prompt", json=_body(1, adaptive_mix=True)).json()["prompt"] == plain
    client.post("/api/quiz/generate", json=_body(1, adaptive_mix=True))
    assert calls[-1]["question_types"] == ["essay"] and calls[-1]["type_counts"] is None

    # On, but the caller did not opt in, or there is no note to read a mastery level from.
    client.put("/api/quiz/adaptive-mix", json={"enabled": True})
    assert client.post("/api/quiz/prompt", json=_body(1)).json()["prompt"] == plain
    client.post("/api/quiz/generate", json=_body(None, adaptive_mix=True))
    assert calls[-1]["question_types"] == ["essay"] and calls[-1]["type_counts"] is None


def test_every_track_uses_the_previewed_counts(ctx):
    client, _, calls = ctx
    client.put("/api/quiz/adaptive-mix", json={"enabled": True})
    for note_id, level in ((1, 0), (2, 6)):
        preview = client.get("/api/quiz/adaptive-mix/preview", params={"note_id": note_id, "count": 5}).json()
        assert preview["enabled"] is True and preview["mastery_level"] == level
        counts = {i["type"]: i["count"] for i in preview["items"]}
        assert counts == mix_counts(level, 5)

        prompt = client.post("/api/quiz/prompt", json=_body(note_id, adaptive_mix=True, prompt_language="en")).json()["prompt"]
        assert ", ".join(f"{qt} × {n}" for qt, n in counts.items()) in prompt
        # Load first: it only generates while the note has no questions.
        client.post("/api/quiz/load", json=_body(note_id, adaptive_mix=True, generate_if_empty=True))
        client.post("/api/quiz/generate", json=_body(note_id, adaptive_mix=True))
        for call in calls[-2:]:
            assert call["type_counts"] == counts and call["question_types"] == list(counts) and call["count"] == 5
    assert len(calls) == 4


def test_save_custom_then_restore_defaults(ctx):
    client, db, _ = ctx
    levels = client.get("/api/quiz/adaptive-mix").json()["default_levels"]
    custom = [{"level": lv["level"], "weights": {"essay": 100, "mcq": 0}} for lv in levels]
    saved = client.put("/api/quiz/adaptive-mix", json={"enabled": True, "levels": custom}).json()
    assert saved["levels"][0]["weights"] == {"essay": 100}
    # Toggling without `levels` keeps the custom percentages.
    assert client.put("/api/quiz/adaptive-mix", json={"enabled": False}).json()["levels"] == saved["levels"]

    custom[3]["weights"] = {"essay": 90}
    bad = client.put("/api/quiz/adaptive-mix", json={"enabled": True, "levels": custom})
    assert bad.status_code == 422 and "add up to 100" in bad.json()["detail"]
    assert client.get("/api/quiz/adaptive-mix").json()["levels"] == saved["levels"]

    restored = client.put("/api/quiz/adaptive-mix", json={"enabled": True, "levels": levels}).json()
    assert restored["levels"] == restored["default_levels"]
    assert db.query(DBQuizMixSettings).one().levels is None


def test_draw_endpoint_and_partial_updates(ctx):
    client, _, _ = ctx
    body = {"note_id": 2, "count": 4, "available": {"mcq": 10, "short_answer": 1}}
    data = client.post("/api/quiz/adaptive-mix/draw", json=body).json()
    assert data["mastery_level"] == 6
    assert {i["type"]: i["count"] for i in data["items"]} == {"mcq": 3, "short_answer": 1}
    assert client.post("/api/quiz/adaptive-mix/draw", json={**body, "note_id": 99}).status_code == 404

    # The checkbox and the percentages are saved separately and never overwrite each other.
    levels = client.get("/api/quiz/adaptive-mix").json()["default_levels"]
    levels[0]["weights"] = {"essay": 100}
    client.put("/api/quiz/adaptive-mix", json={"enabled": True})
    saved = client.put("/api/quiz/adaptive-mix", json={"levels": levels}).json()
    assert saved["enabled"] is True and saved["levels"][0]["weights"] == {"essay": 100}


def test_preview_rejects_unknown_note_and_bad_count(ctx):
    client, _, _ = ctx
    assert client.get("/api/quiz/adaptive-mix/preview", params={"note_id": 99}).status_code == 404
    assert client.get("/api/quiz/adaptive-mix/preview", params={"note_id": 1, "count": 0}).status_code == 422
