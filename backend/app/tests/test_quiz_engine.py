import json
import tempfile
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from backend.app.domain.quiz_engine import (
    generate_questions_via_function_calling,
    load_inline_schema_questions,
    load_sidecar_questions,
    validate_questions,
)


def test_source_1_loads_questions_json_sidecar_from_wiki_bundle():
    with tempfile.TemporaryDirectory() as tmp:
        vault = Path(tmp)
        bundle = vault / "wiki" / "AI" / "clustering"
        bundle.mkdir(parents=True)
        (bundle / "index.md").write_text(
            "---\nid: doc.clustering\ntitle: Clustering\n---\n\n# Clustering\nUnsupervised.\n",
            encoding="utf-8",
        )
        (bundle / "questions.json").write_text(
            json.dumps(
                {
                    "version": 1,
                    "doc_id": "doc.clustering",
                    "questions": [
                        {
                            "type": "mcq",
                            "prompt": "Which paradigm does clustering belong to?",
                            "options": ["Supervised", "Unsupervised", "Reinforcement"],
                            "answer": "Unsupervised",
                            "explanation": "Clustering discovers groups without labels.",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

        questions = load_sidecar_questions(str(vault), "doc.clustering")
        assert len(questions) == 1
        assert questions[0].type == "mcq"
        assert questions[0].source == "sidecar"
        assert len(questions[0].options) == 3
        assert questions[0].answer == "Unsupervised"


def test_source_2_loads_inline_schema_questions():
    inline = [
        {
            "type": "short_answer",
            "prompt": "Why does k-means need a distance metric?",
            "answer": "To assign points to the nearest centroid.",
            "rubric": ["distance", "centroid"],
        },
        {
            "type": "true_false",
            "prompt": "Clustering requires labeled training data.",
            "answer": False,
            "explanation": "Clustering is unsupervised.",
        },
    ]
    questions = load_inline_schema_questions(inline)
    assert len(questions) == 2
    assert questions[0].source == "inline_schema"
    assert questions[1].type == "true_false"
    assert questions[1].answer is False


def test_source_3_generates_questions_via_llm_function_calling_mock():
    class FakeModels:
        def generate_content(self, model, contents, config):
            return SimpleNamespace(
                function_calls=[
                    SimpleNamespace(
                        name="submit_quiz_questions",
                        args={
                            "questions": [
                                {
                                    "type": "mcq",
                                    "prompt": "What does SM-2 adjust after each review?",
                                    "options": [
                                        "Ease factor and interval",
                                        "Font size",
                                    ],
                                    "answer": "Ease factor and interval",
                                    "explanation": "SM-2 scales intervals by ease factor.",
                                },
                                {
                                    "type": "open",
                                    "prompt": "Compare SM-2 with fixed 2^n intervals.",
                                    "reference_points": ["adaptive ease", "fixed exponential"],
                                },
                            ]
                        },
                    )
                ]
            )

    fake_client = SimpleNamespace(models=FakeModels())
    questions = generate_questions_via_function_calling(
        title="Spaced Repetition",
        content="SM-2 adapts intervals based on ease factor.",
        count=2,
        question_types=("mcq", "open"),
        client=fake_client,
    )
    assert len(questions) == 2
    assert questions[0].type == "mcq"
    assert questions[0].source == "llm"
    assert len(questions[0].options) == 2
    assert questions[1].type == "open"


def test_mcq_validation_rejects_answer_not_in_options():
    with pytest.raises(ValidationError):
        validate_questions(
            [
                {
                    "type": "mcq",
                    "prompt": "Pick one",
                    "options": ["A", "B"],
                    "answer": "C",
                }
            ],
            "llm",
        )


def test_generate_questions_with_related_concepts_context():
    captured_prompts = []

    class FakeModels:
        def generate_content(self, model, contents, config):
            captured_prompts.append(contents)
            return SimpleNamespace(
                function_calls=[
                    SimpleNamespace(
                        name="submit_quiz_questions",
                        args={
                            "questions": [
                                {
                                    "type": "short_answer",
                                    "prompt": "Compare Attention with RNN sequence processing.",
                                    "answer": "Attention computes pairwise token interactions in parallel, unlike RNN recurrence.",
                                    "explanation": "Cross-concept contrast.",
                                }
                            ]
                        },
                    )
                ]
            )

    fake_client = SimpleNamespace(models=FakeModels())
    qs = generate_questions_via_function_calling(
        title="Attention",
        content="Scaled dot-product attention computes weighted sums.",
        count=1,
        question_types=("short_answer",),
        related_concepts=[
            {"label": "RNN", "relation": "contrasts_with", "summary": "Sequential hidden state update"}
        ],
        client=fake_client,
        difficulty=4,
    )
    assert len(qs) == 1
    assert "Target difficulty: 4 star(s) out of 5" in captured_prompts[0]
    assert "Related Neighbor Concepts" in captured_prompts[0]
    assert "RNN (contrasts_with)" in captured_prompts[0]


def test_question_difficulty_roundtrip_and_legacy_compatibility():
    question = {"type": "short_answer", "prompt": "Why?", "answer": "Because"}
    assert validate_questions([question], "manual")[0].difficulty is None
    for stars in (1, 2, 3, 4, 5):
        parsed = validate_questions([{**question, "difficulty": stars}], "manual")[0]
        assert parsed.model_dump(mode="json")["difficulty"] == stars
        assert validate_questions([parsed.model_dump(mode="json")], "bank")[0].difficulty == stars
    for legacy, expected in (("beginner", 2), ("medium", 3), ("hard", 4)):
        parsed = validate_questions([{**question, "difficulty": legacy}], "bank")[0]
        assert parsed.difficulty == expected
    for invalid in ("expert", 0, 6, True):
        with pytest.raises(ValidationError):
            validate_questions([{**question, "difficulty": invalid}], "manual")


def test_generation_request_validates_target_difficulty():
    from backend.app.schemas.quiz import QuizGenerateRequest
    request = QuizGenerateRequest(title="Note", content="Content", difficulty=3)
    assert request.difficulty == 3
    assert QuizGenerateRequest(title="Note", content="Content", difficulty="hard").difficulty == 4
    assert QuizGenerateRequest(title="Note", content="Content").difficulty is None
    for invalid in ("advanced", 0, 6, False):
        with pytest.raises(ValidationError):
            QuizGenerateRequest(title="Note", content="Content", difficulty=invalid)


def test_dedup_block_supports_up_to_max_dedup_prompts():
    from backend.app.domain.quiz_engine import MAX_DEDUP_PROMPTS, _dedup_block

    assert MAX_DEDUP_PROMPTS == 100
    prompts_45 = [f"Existing question #{i}" for i in range(1, 46)]
    block_45 = _dedup_block(prompts_45, rules_lang="en")
    assert "Existing question #31" in block_45
    assert "Existing question #45" in block_45

    prompts_120 = [f"Q#{i:03d}" for i in range(1, 121)]
    block_120 = _dedup_block(prompts_120, rules_lang="zh-Hant")
    assert "Q#100" in block_120
    assert "Q#101" not in block_120


def _isolated_quiz_client(tmp_path, monkeypatch):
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
    db = Session()
    try:
        db.add(
            DBUser(
                username="local",
                email="local@mentorion.app",
                hashed_password="local",
                is_active=True,
                created_at="2026-12-15T00:00:00Z",
            )
        )
        db.flush()
        note = DBNote(
            user_id=1,
            source_doc_id="mentorion.dedup_test_1",
            title="Dedup Note",
            content="# Dedup\n\nSome content.",
            tags=["ml"],
            type="new",
            pattern="C",
            created_at="2026-12-15T00:00:00Z",
            first_date="2026-12-15",
        )
        db.add(note)
        db.commit()
        db.refresh(note)
        qs = validate_questions(
            [
                {"type": "true_false", "prompt": "Unique existing prompt A?", "answer": True},
                {"type": "true_false", "prompt": "Unique existing prompt B?", "answer": False},
            ],
            "manual",
        )
        qb_domain.append_questions_for_note(db, note, qs)
        note_id = note.id
    finally:
        db.close()
    return TestClient(app), note_id, app


def test_quiz_prompt_and_generate_avoid_duplicates_toggle(tmp_path, monkeypatch):
    from backend.app.api.v1.routers import quiz as quiz_router

    client, note_id, app = _isolated_quiz_client(tmp_path, monkeypatch)
    try:
        # 1. /api/quiz/prompt includes existing prompts by default (avoid_duplicates=True)
        res_on = client.post(
            "/api/quiz/prompt",
            json={
                "note_id": note_id,
                "title": "Dedup Note",
                "content": "# Dedup\n\nSome content.",
                "count": 2,
                "question_types": ["mcq"],
                "prompt_language": "zh-Hant",
            },
        )
        assert res_on.status_code == 200
        prompt_on = res_on.json()["prompt"]
        assert "已經出過的題目" in prompt_on
        assert "Unique existing prompt A?" in prompt_on
        assert "Unique existing prompt B?" in prompt_on

        # 2. /api/quiz/prompt omits existing prompts when avoid_duplicates=False
        res_off = client.post(
            "/api/quiz/prompt",
            json={
                "note_id": note_id,
                "title": "Dedup Note",
                "content": "# Dedup\n\nSome content.",
                "count": 2,
                "question_types": ["mcq"],
                "prompt_language": "zh-Hant",
                "avoid_duplicates": False,
            },
        )
        assert res_off.status_code == 200
        prompt_off = res_off.json()["prompt"]
        assert "Unique existing prompt A?" not in prompt_off
        assert "已經出過的題目" not in prompt_off

        # 3. /api/quiz/generate respects avoid_duplicates=True vs False
        captured_existing = []

        def fake_generate(**kwargs):
            captured_existing.append(list(kwargs.get("existing_prompts", [])))
            return validate_questions(
                [{"type": "true_false", "prompt": f"Generated #{len(captured_existing)}?", "answer": True}],
                "llm",
            )

        monkeypatch.setattr(quiz_router, "generate_questions_via_function_calling", fake_generate)

        g1 = client.post(
            "/api/quiz/generate",
            json={
                "note_id": note_id,
                "title": "Dedup Note",
                "content": "# Dedup\n\nSome content.",
                "count": 1,
                "question_types": ["true_false"],
            },
        )
        assert g1.status_code == 200
        assert captured_existing[0] == ["Unique existing prompt A?", "Unique existing prompt B?"]

        g2 = client.post(
            "/api/quiz/generate",
            json={
                "note_id": note_id,
                "title": "Dedup Note",
                "content": "# Dedup\n\nSome content.",
                "count": 1,
                "question_types": ["true_false"],
                "avoid_duplicates": False,
            },
        )
        assert g2.status_code == 200
        assert captured_existing[1] == []
    finally:
        app.dependency_overrides.clear()


def test_question_rules_multi_select_and_legacy_difficulty():
    from backend.app.domain.quiz_engine import build_bridge_prompt

    # Multi-select difficulties (en & zh-Hant), with duplicates and unsorted order normalized
    en_multi = build_bridge_prompt(
        title="T",
        content="C",
        count=3,
        question_types=["mcq"],
        difficulties=[5, 2, 4, 2],
        language="en",
        rules_lang="en",
    )
    assert "Target difficulties: design questions strictly within 2, 4, 5 star(s) out of 5" in en_multi

    zh_multi = build_bridge_prompt(
        title="T",
        content="C",
        count=3,
        question_types=["mcq"],
        difficulties=[2, 4, 5],
        language="zh-Hant",
        rules_lang="zh-Hant",
    )
    assert "目標難度：僅出 2, 4, 5 星難度的題目" in zh_multi

    # Single difficulty via list matches legacy singular `difficulty`
    en_single_list = build_bridge_prompt(
        title="T", content="C", count=3, question_types=["mcq"], difficulties=[3], rules_lang="en"
    )
    en_single_legacy = build_bridge_prompt(
        title="T", content="C", count=3, question_types=["mcq"], difficulty=3, rules_lang="en"
    )
    assert "Target difficulty: 3 star(s) out of 5." in en_single_list
    assert en_single_list == en_single_legacy

    # Empty difficulties emits no target difficulty line
    en_none = build_bridge_prompt(
        title="T", content="C", count=3, question_types=["mcq"], difficulties=[], rules_lang="en"
    )
    assert "Target difficulty" not in en_none
    assert "Target difficulties" not in en_none


def test_question_explain_prompt_and_llm_endpoints(tmp_path, monkeypatch):
    from backend.app.core.llm.base import BaseLLMProvider, LLMNotConfiguredError, ProviderCapabilities
    from backend.app.domain import quiz_engine as qe

    client, note_id, app = _isolated_quiz_client(tmp_path, monkeypatch)
    try:
        # 1. /api/quiz/explain-prompt works with note_id fallback & no API key
        p_res = client.post(
            "/api/quiz/explain-prompt",
            json={
                "note_id": note_id,
                "title": "Dedup Note",
                "content": "",
                "question_type": "mcq",
                "prompt": "Which statement holds?",
                "options": ["Option A", "Option B"],
                "correct_answer": "Option A",
                "user_answer": "Option B",
                "is_correct": False,
                "existing_explanation": "A is true by definition.",
                "followup_question": "Why is Option B wrong?",
                "language": "zh-Hant",
            },
        )
        assert p_res.status_code == 200
        prompt_text = p_res.json()["prompt"]
        assert "Option A" in prompt_text and "Option B" in prompt_text
        assert "Why is Option B wrong?" in prompt_text
        assert "Some content." in prompt_text  # loaded via note_id fallback

        # 2. /api/quiz/explain calls BaseLLMProvider.generate_text
        captured = []

        class _FakeProvider(BaseLLMProvider):
            provider_id = "mock"
            display_name = "Mock"
            capabilities = ProviderCapabilities()

            def is_configured(self) -> bool:
                return True

            def get_model_name(self, override=None) -> str:
                return "mock-model"

            def call_tool(self, *args, **kwargs):
                raise AssertionError("not used")

            def generate_text(self, prompt: str, temperature: float = 0.3, model=None) -> str:
                captured.append(prompt)
                return "## 深度解析\n\n- Option A 成立，Option B 違反前提。"

        monkeypatch.setattr(qe, "require_active_provider", lambda: _FakeProvider())
        e_res = client.post(
            "/api/quiz/explain",
            json={
                "note_id": note_id,
                "title": "Dedup Note",
                "content": "",
                "question_type": "mcq",
                "prompt": "Which statement holds?",
                "options": ["Option A", "Option B"],
                "correct_answer": "Option A",
                "user_answer": "Option B",
                "is_correct": False,
                "language": "zh-Hant",
            },
        )
        assert e_res.status_code == 200
        assert "Option A 成立" in e_res.json()["explanation"]
        assert len(captured) == 1 and "Some content." in captured[0]

        # 3. Missing API key returns 503
        def _raise_missing():
            raise LLMNotConfiguredError("No LLM key configured.")

        monkeypatch.setattr(qe, "require_active_provider", _raise_missing)
        err_res = client.post(
            "/api/quiz/explain",
            json={
                "title": "Dedup Note",
                "content": "Body",
                "question_type": "true_false",
                "prompt": "Is X true?",
            },
        )
        assert err_res.status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_coach_remediate_prompt_bridge_and_parse_roundtrip(tmp_path, monkeypatch):
    client, note_id, app = _isolated_quiz_client(tmp_path, monkeypatch)
    try:
        res = client.post(
            "/api/coach/remediate-prompt",
            json={
                "note_id": note_id,
                "missed_prompt": "Why does variance stabilize?",
                "user_answer": "Wrong choice",
                "gap_notes": "Denominator factor",
                "count": 2,
                "language": "zh-Hant",
            },
        )
        assert res.status_code == 200
        prompt_text = res.json()["prompt"]
        assert "Why does variance stabilize?" in prompt_text
        assert "Wrong choice" in prompt_text
        assert "Denominator factor" in prompt_text
        assert "Unique existing prompt A?" in prompt_text
        assert '"questions"' in prompt_text

        # Simulated external LLM reply can be parsed and saved directly to the same note
        save_res = client.post(
            "/api/quiz/parse",
            json={
                "note_id": note_id,
                "save": True,
                "text": json.dumps(
                    {
                        "questions": [
                            {
                                "type": "short_answer",
                                "difficulty": 3,
                                "prompt": "Explain the denominator role in stabilization.",
                                "answer": "Dividing by sqrt(d_k) keeps dot-product variance at 1.",
                                "explanation": "Prevents softmax saturation.",
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
            },
        )
        assert save_res.status_code == 200
        assert save_res.json()["added"] == 1
    finally:
        app.dependency_overrides.clear()


def test_chat_quiz_prompt_follows_the_chosen_types_levels_and_count(tmp_path, monkeypatch):
    client, note_id, app = _isolated_quiz_client(tmp_path, monkeypatch)
    try:
        def ask(**body):
            return client.post("/api/quiz/chat-prompt", json={"note_id": note_id, "question_types": ["mcq", "open"], **body})

        zh = ask(count=7, difficulties=[4, 2]).json()["prompt"]
        assert "總共 7 題" in zh and "選擇題 (`mcq`)、開放題 (`open`)" in zh
        assert "僅出 2, 4 星難度" in zh and "一次只出一題" in zh
        assert "`mcq` 的選項要難以分辨" in zh  # the same option rules as question generation
        assert "Some content." in zh and "JSON" not in zh

        en = ask(language="en", question_types=["essay"]).json()["prompt"]
        assert "5 questions in total" in en and "essay (`essay`)" in en
        assert "Target difficult" not in en and "options" not in en

        assert ask(question_types=[]).status_code == 422
        assert ask(note_id=note_id + 99).status_code == 404
    finally:
        app.dependency_overrides.clear()
