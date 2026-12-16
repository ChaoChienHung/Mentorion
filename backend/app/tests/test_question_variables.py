"""Parameterized questions: safe `{{expr}}` evaluation, schema validation, and serve-time instantiation."""

import random

import pytest
from pydantic import TypeAdapter, ValidationError

from backend.app.core.question_variables import TemplateError, evaluate, format_number, instantiate
from backend.app.domain import question_bank as qb_domain
from backend.app.domain.quiz_engine import build_bridge_prompt, parse_pasted_questions
from backend.app.schemas.quiz import QuizQuestionItem
from backend.app.tests.test_task_scheduling import _make_test_client

ADAPTER = TypeAdapter(QuizQuestionItem)

SPEED_MCQ = {
    "type": "mcq",
    "prompt": "A car travels at {{v}} km/h for {{t}} hours. How far?",
    "options": ["{{v*t}} km", "{{v+t}} km", "{{v*t*2}} km"],
    "answer": "{{v*t}} km",
    "explanation": "{{v}} × {{t}} = {{v*t}}",
    "variables": [{"name": "v", "min": 40, "max": 120, "step": 10}, {"name": "t", "values": [2, 3, 4]}],
}


def test_evaluate_whitelists_arithmetic_and_math_functions():
    env = {"a": 7, "b": 2}
    assert evaluate("a*b + a // b - a % b", env) == 14 + 3 - 1
    assert evaluate("round(a / b, 1) + sqrt(16) + max(a, b) ** 2", env) == 3.5 + 4 + 49
    for bad in ["__import__('os')", "a.real", "[a]", "open", "c + 1", "lambda: 1", "a if b else 1"]:
        with pytest.raises(TemplateError):
            evaluate(bad, env)
    with pytest.raises(TemplateError):
        evaluate("a / (b - 2)", env)
    with pytest.raises(TemplateError):
        evaluate("10 ** 1000", env)


def test_format_number_trims_floats_and_keeps_integers_bare():
    assert format_number(240.0) == "240"
    assert format_number(1 / 3) == "0.333333"
    assert format_number(2.5) == "2.5"
    assert format_number(-0.0000001) == "0"


def test_schema_accepts_list_form_and_rejects_unusable_templates():
    q = ADAPTER.validate_python(SPEED_MCQ)
    assert set(q.variables) == {"v", "t"} and q.variables["t"].values == [2, 3, 4]
    bad_cases = [
        {"variables": [{"name": "v", "min": 1, "max": 3}], "prompt": "{{w}} ___"},  # unknown name
        {"variables": [{"name": "v", "values": [0]}], "prompt": "{{1/v}} ___"},  # always fails
        {"variables": [{"name": "v", "min": 1, "max": 3}], "prompt": "no template ___"},
        {"variables": [{"name": "v", "min": 5, "max": 1}], "prompt": "{{v}} ___"},
        {"variables": [{"name": "sqrt", "min": 1, "max": 3}], "prompt": "{{sqrt}} ___"},
        {"variables": [{"name": "v"}], "prompt": "{{v}} ___"},
    ]
    for case in bad_cases:
        with pytest.raises(ValidationError):
            ADAPTER.validate_python({"type": "fill_in_blank", "blanks": ["x"], **case})
    # Options that always render alike are rejected.
    with pytest.raises(ValidationError):
        ADAPTER.validate_python(
            {**SPEED_MCQ, "options": ["{{v*t}} km", "{{t*v}} km"], "answer": "{{v*t}} km"}
        )
    # Plain questions keep literal braces (e.g. LaTeX) untouched.
    plain = ADAPTER.validate_python({"type": "fill_in_blank", "prompt": "$\\frac{{a}}{b}$ = ___", "blanks": ["x"]})
    assert plain.prompt == "$\\frac{{a}}{b}$ = ___" and plain.variables is None


def test_instantiate_fills_every_field_and_keeps_answer_in_options():
    stored = ADAPTER.validate_python(SPEED_MCQ).model_dump(mode="json")
    for seed in range(20):
        served = instantiate(stored, random.Random(seed))
        v, t = served["variable_values"]["v"], served["variable_values"]["t"]
        assert 40 <= v <= 120 and v % 10 == 0 and t in (2, 3, 4)
        assert served["variables"] is None
        assert served["answer"] == f"{v * t} km" and served["answer"] in served["options"]
        assert len(set(served["options"])) == len(served["options"])
        assert served["prompt"] == f"A car travels at {v} km/h for {t} hours. How far?"
        assert "{{" not in served["explanation"]
        ADAPTER.validate_python(served)  # a served copy is an ordinary valid question


def test_prompt_rules_explain_variables_with_examples_only_for_fitting_types():
    en = build_bridge_prompt("t", "c", 1, ["mcq"], language="en")
    assert "Good fit (use variables)" in en and "Poor fit" in en and '{"name": "v", "min": 40' in en
    zh = build_bridge_prompt("t", "c", 1, ["fill_in_blank"], language="zh-Hant")
    assert "適合用變數的例子" in zh and "不適合" in zh
    assert "variables" not in build_bridge_prompt("t", "c", 1, ["short_essay"], language="en").split("```json")[0]
    # A pasted reply using the list form parses into a stored template.
    parsed, issues = parse_pasted_questions('{"questions": [' + __import__("json").dumps(SPEED_MCQ) + "]}")
    assert not issues and parsed[0].variables and parsed[0].answer == "{{v*t}} km"


def test_api_stores_template_and_serves_fresh_numbers(tmp_path, monkeypatch):
    monkeypatch.setattr(qb_domain, "LEGACY_QUESTION_BANK_PATH", tmp_path / "questions.json")
    client, _ = _make_test_client()
    try:
        body = {k: v for k, v in SPEED_MCQ.items()}
        res = client.post("/api/questions/manual", json={**body, "category": "Physics"})
        assert res.status_code == 201, res.text
        qid = res.json()["question"]["id"]

        # The bank keeps the template.
        stored = client.get(f"/api/questions/{qid}").json()["question"]
        assert stored["answer"] == "{{v*t}} km" and set(stored["variables"]) == {"v", "t"}
        assert stored.get("variable_values") is None

        # Practice pools serve a filled-in copy with the same id.
        served = client.post("/api/quiz/pool", json={"question_ids": [qid]}).json()["questions"][0]
        assert served["id"] == qid and served["variables"] is None
        assert "{{" not in served["prompt"] and served["answer"] in served["options"]
        v, t = served["variable_values"]["v"], served["variable_values"]["t"]
        assert served["answer"] == f"{format_number(v * t)} km"

        # A template that cannot render is refused on save and on edit.
        broken = {**body, "options": ["{{v*t}} km", "{{x}} km"]}
        assert client.post("/api/questions/manual", json=broken).status_code == 422
        assert client.put(f"/api/questions/{qid}", json=broken).status_code == 422

        # Editing without variables turns it back into a plain question.
        plain = {"type": "mcq", "prompt": "2 + 2?", "options": ["4", "5"], "answer": "4"}
        assert client.put(f"/api/questions/{qid}", json=plain).status_code == 200
        assert client.get(f"/api/questions/{qid}").json()["question"]["variables"] is None
    finally:
        from backend.app.main import app

        app.dependency_overrides.clear()


def test_blank_accept_does_not_pin_numbers_into_parameterized_blanks(tmp_path, monkeypatch):
    monkeypatch.setattr(qb_domain, "LEGACY_QUESTION_BANK_PATH", tmp_path / "questions.json")
    client, _ = _make_test_client()
    try:
        res = client.post(
            "/api/questions/manual",
            json={
                "type": "fill_in_blank",
                "prompt": "{{a}} + {{b}} = ___",
                "blanks": ["{{a+b}}"],
                "variables": {"a": {"min": 1, "max": 9}, "b": {"min": 1, "max": 9}},
            },
        )
        assert res.status_code == 201, res.text
        qid = res.json()["question"]["id"]
        accept = client.post(f"/api/questions/{qid}/blanks/accept", json={"user_blanks": ["12"]})
        assert accept.status_code == 200, accept.text
        assert client.get(f"/api/questions/{qid}").json()["question"]["blanks"] == ["{{a+b}}"]
    finally:
        from backend.app.main import app

        app.dependency_overrides.clear()
