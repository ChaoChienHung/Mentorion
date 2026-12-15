"""Multiple-answer (multi_select) questions: schema, LLM/Prompt Bridge parsing, manual creation."""
import json
import pytest
from pydantic import TypeAdapter, ValidationError

from backend.app.schemas.quiz import MultiSelectQuestion, QuizQuestionItem
from backend.app.domain.quiz_engine import (
    build_bridge_prompt,
    parse_pasted_questions,
    _question_rules,
    validate_questions,
)

_ITEM = TypeAdapter(QuizQuestionItem)


def test_multi_select_keeps_answers_in_option_order():
    q = MultiSelectQuestion(prompt="Pick all synonyms of big", options=["large", "tiny", "huge"], answers=["huge", "large"])
    assert q.answers == ["large", "huge"]


def test_multi_select_accepts_indexes_and_dedups():
    q = MultiSelectQuestion(prompt="p", options=["a", "b", "c"], answers=["0", "2", "a"])
    assert q.answers == ["a", "c"]


def test_multi_select_accepts_answer_field_from_llm():
    q = _ITEM.validate_python({"type": "multi_select", "prompt": "p", "options": ["a", "b"], "answer": ["b"]})
    assert q.answers == ["b"]
    q = _ITEM.validate_python({"type": "multi_select", "prompt": "p", "options": ["a", "b"], "answer": "a"})
    assert q.answers == ["a"]


@pytest.mark.parametrize(
    "payload",
    [
        {"options": ["a", "b"], "answers": ["z"]},  # not an option
        {"options": ["a", "b"], "answers": []},  # no correct answer
        {"options": ["a"], "answers": ["a"]},  # too few options
        {"options": ["a", "a"], "answers": ["a"]},  # duplicate options
    ],
)
def test_multi_select_rejects_invalid(payload):
    with pytest.raises(ValidationError):
        MultiSelectQuestion(prompt="p", **payload)


def test_validate_questions_round_trip():
    [q] = validate_questions([{"type": "multi_select", "prompt": "p", "options": ["a", "b", "c"], "answers": ["a", "c"]}], "llm")
    assert q.type == "multi_select" and q.answers == ["a", "c"] and q.source == "llm"


def test_bridge_prompt_mentions_multi_select_only_when_requested():
    with_multi = build_bridge_prompt("T", "C", question_types=["multi_select"])
    assert '"answers"' in with_multi and "multi_select" in with_multi
    without = build_bridge_prompt("T", "C", question_types=["mcq"])
    assert "multi_select" not in without


def test_bridge_prompt_includes_related_concepts():
    prompt = build_bridge_prompt(
        "T", "C", related_concepts=[{"label": "Bagging", "relation": "contrasts_with", "summary": "variance"}]
    )
    assert "Bagging (contrasts_with): variance" in prompt
    assert "Related Neighbor Concepts" not in build_bridge_prompt("T", "C")


def test_parse_pasted_multi_select():
    text = '{"questions": [{"type": "multi_select", "prompt": "p", "options": ["a", "b", "c"], "answers": ["b", "c"]}]}'
    questions, issues = parse_pasted_questions(text)
    assert not issues
    assert questions[0].answers == ["b", "c"]


def test_manual_multi_select_question(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool

    from backend.app.api.v1.dependencies import limiter
    from backend.app.db.base import Base
    from backend.app.db.dependency import get_db
    from backend.app.db.models import Note as DBNote, User as DBUser
    from backend.app.domain import question_bank as qb_domain
    from backend.app.main import app

    limiter.store.clear()
    monkeypatch.setattr(qb_domain, "DEFAULT_QUESTION_BANK_PATH", tmp_path / "questions.json")
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        db = Session()
        db.add(DBUser(username="local", email="l@m.app", hashed_password="x", is_active=True, created_at="2026-12-14T00:00:00Z"))
        note = DBNote(user_id=1, question_ids=[], title="Speed", content="fast quick rapid", type="new",
                      pattern="C", created_at="2026-12-14T00:00:00Z", first_date="2026-12-14")
        db.add(note)
        db.commit()
        sample_note_id = note.id
        db.close()
        client = TestClient(app)
        _run_manual_multi_select(client, sample_note_id)
        _run_export(client, sample_note_id)
    finally:
        app.dependency_overrides.clear()


def _run_manual_multi_select(client, sample_note_id):
    res = client.post(
        "/api/questions/manual",
        json={"note_id": sample_note_id, "type": "multi_select", "prompt": "Pick synonyms of fast",
              "options": ["quick", "slow", "rapid"], "answers": ["quick", "rapid"]},
    )
    assert res.status_code == 201, res.text
    bank = client.get(f"/api/notes/{sample_note_id}/questions").json()
    saved = [q for q in bank["questions"] if q["type"] == "multi_select"]
    assert saved and saved[0]["answers"] == ["quick", "rapid"]


def _run_export(client, sample_note_id):
    client.post(
        "/api/questions/manual",
        json={"note_id": sample_note_id, "type": "mcq", "prompt": "Opposite of fast?",
              "options": ["slow", "quick"], "answer": "slow", "explanation": "antonym"},
    )
    csv_res = client.get(f"/api/notes/{sample_note_id}/questions/export?format=csv")
    assert csv_res.status_code == 200
    assert csv_res.headers["content-type"].startswith("text/csv")
    assert "attachment" in csv_res.headers["content-disposition"]
    rows = csv_res.text.strip().splitlines()
    assert rows[0] == "id,type,difficulty,front,back,options,explanation"
    assert any("multi_select" in r and "quick; rapid" in r for r in rows[1:])

    md = client.get(f"/api/notes/{sample_note_id}/questions/export?format=md").text
    assert md.startswith("# Speed")
    assert "- [ ] A. quick" in md and "- ( ) A. slow" in md
    assert "A, C（quick; rapid）" in md and "— antonym" in md
    no_answers = client.get(f"/api/notes/{sample_note_id}/questions/export?format=md&answers=false").text
    assert "## 解答" not in no_answers

    assert client.get(f"/api/notes/{sample_note_id}/questions/export?format=apkg").status_code == 422
    missing = client.get("/api/notes/999999/questions/export")
    assert missing.status_code == 404 and missing.json()["code"] == "not_found"


def test_parser_keeps_any_number_of_options():
    """Option counts are not fixed at four: 2, 7 and 8 options all survive parsing intact."""
    seven = [f"opt {i}" for i in range(7)]
    eight = [f"choice {i}" for i in range(8)]
    text = json.dumps({"questions": [
        {"type": "mcq", "prompt": "p1", "options": ["yes", "no"], "answer": "no", "explanation": "e"},
        {"type": "mcq", "prompt": "p2", "options": seven, "answer": "opt 6", "explanation": "e"},
        {"type": "multi_select", "prompt": "p3", "options": eight, "answers": ["choice 0", "choice 7"], "explanation": "e"},
    ]})
    questions, issues = parse_pasted_questions(text)
    assert not issues
    assert [len(q.options) for q in questions] == [2, 7, 8]
    assert questions[1].answer == "opt 6"
    assert questions[2].answers == ["choice 0", "choice 7"]


def test_rules_do_not_fix_option_count():
    for lang in ("en", "zh-Hant"):
        rules = _question_rules(5, ["mcq", "multi_select"], None, None, rules_lang=lang)
        assert "2-5" not in rules and "3-6" not in rules and "2–5" not in rules and "3–6" not in rules
