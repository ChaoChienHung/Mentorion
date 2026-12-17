"""Prompt Bridge: copyable question-generation prompt + parsing a pasted external LLM reply."""
import json

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.api.v1.dependencies import limiter
from backend.app.db.base import Base
from backend.app.db.dependency import get_db
from backend.app.db.models import Note as DBNote, User as DBUser
from backend.app.domain import question_bank as qb_domain
from backend.app.domain.quiz_engine import (
    build_bridge_prompt,
    extract_json_text,
    parse_pasted_questions,
    validate_questions,
)
from backend.app.main import app


def _reply(questions, fenced=True):
    body = json.dumps({"questions": questions}, ensure_ascii=False)
    return f"好的，以下是題目：\n```json\n{body}\n```\n祝學習順利" if fenced else body


GOOD = [
    {"type": "mcq", "prompt": "Clustering is?", "options": ["supervised", "unsupervised"], "answer": "unsupervised", "difficulty": 2},
    {"type": "fill_in_blank", "prompt": "K-means minimizes ___ distance.", "blanks": ["within-cluster"]},
    {"type": "true_false", "prompt": "K must be chosen up front in k-means.", "answer": "true"},
    {"type": "short_essay", "prompt": "Compare k-means and DBSCAN.", "reference_points": ["shape", "noise"]},
]


def test_build_bridge_prompt_shares_rules_and_asks_for_json():
    prompt = build_bridge_prompt("Clustering", "Clustering groups points.", 4, ["mcq", "fill_in_blank"], ["Old question?"], "zh-Hant", 3, rules_lang="en")
    assert "Generate 4 high-signal" in prompt
    assert "Allowed question types: [mcq, fill_in_blank]" in prompt
    assert "Traditional Chinese" in prompt
    assert "Target difficulty: 3" in prompt
    assert "Old question?" in prompt
    assert '"blanks"' in prompt and '"options"' in prompt
    assert '"short_essay"' not in prompt
    assert "submit_quiz_questions" not in prompt
    assert prompt.rstrip().endswith("Clustering groups points.")


def test_bridge_prompt_rules_language_is_independent_of_question_language():
    # zh-Hant rules, English questions: instructions in Chinese, the JSON shape and field names unchanged.
    zh_rules = build_bridge_prompt("Clustering", "Clustering groups points.", 2, ["mcq", "fill_in_blank"], ["Old?"], "en", 2, rules_lang="zh-Hant")
    en_rules = build_bridge_prompt("Clustering", "Clustering groups points.", 2, ["mcq", "fill_in_blank"], ["Old?"], "en", 2, rules_lang="en")
    assert "出 2 題" in zh_rules and "一律使用英文" in zh_rules and "已經出過的題目" in zh_rules
    assert "Generate 2 high-signal" not in zh_rules
    assert "strictly in English" in en_rules

    def json_block(p):
        return p.split("```json\n", 1)[1].split("\n```", 1)[0]

    assert json_block(zh_rules) == json_block(en_rules)
    # Rules language defaults to the question language when translated, else English.
    assert "一律使用繁體中文" in build_bridge_prompt("t", "c", 1, ["mcq"], language="zh-Hant")
    assert "strictly in English" in build_bridge_prompt("t", "c", 1, ["mcq"], language="en")
    assert "Generate 1 high-signal" in build_bridge_prompt("t", "c", 1, ["mcq"], language="ja")


def test_option_rules_only_when_choice_types_requested():
    # Distractor rules: same concept, partially correct, similar length. Shared by every track via _question_rules.
    en = build_bridge_prompt("t", "c", 1, ["mcq"], language="en")
    assert "partially correct" in en and "same length" in en
    zh = build_bridge_prompt("t", "c", 1, ["multi_select"], language="zh-Hant")
    assert "部分正確" in zh and "長度" in zh
    no_choice = build_bridge_prompt("t", "c", 1, ["fill_in_blank", "short_essay"], language="en")
    assert "partially correct" not in no_choice


def test_blank_rule_keeps_blanks_out_of_math():
    # A `___` inside `$...$` breaks KaTeX, so the fill-in rule says to keep blanks in plain text.
    assert "never inside `$...$` math" in build_bridge_prompt("t", "c", 1, ["fill_in_blank"], language="en")
    assert "不可放進 `$...$` 公式" in build_bridge_prompt("t", "c", 1, ["fill_in_blank"], language="zh-Hant")


def test_extract_json_text_strips_fences_and_chatter():
    assert extract_json_text('Sure!\n```json\n{"a": 1}\n```\nBye') == '{"a": 1}'
    assert extract_json_text('Result: [{"a": 1}] done') == '[{"a": 1}]'


def test_parse_multiple_questions_from_fenced_reply():
    questions, issues = parse_pasted_questions(_reply(GOOD))
    assert issues == []
    assert [q.type for q in questions] == ["mcq", "fill_in_blank", "true_false", "short_essay"]
    assert all(q.source == "llm" for q in questions)
    assert questions[2].answer is True


def test_parse_accepts_bare_list_and_curly_blank_syntax():
    questions, issues = parse_pasted_questions(json.dumps([{"type": "fill_in_blank", "prompt": "A {{b}} c {{d}}"}]))
    assert issues == []
    assert questions[0].prompt == "A ___ c ___"
    assert questions[0].blanks == ["b", "d"]


def test_parse_reports_question_number_and_field():
    bad = [
        GOOD[0],
        {"type": "mcq", "prompt": "x", "options": ["a", "b"], "answer": "c"},
        {"type": "essay2", "prompt": "x"},
        {"type": "fill_in_blank", "prompt": "no blanks here"},
        "oops",
    ]
    questions, issues = parse_pasted_questions(_reply(bad, fenced=False))
    pairs = {(i["index"], i["field"]) for i in issues}
    assert (2, "answer") in pairs
    assert (3, "type") in pairs
    assert (4, "blanks") in pairs
    assert (5, "") in pairs
    assert not any(i["index"] == 1 for i in issues)


def test_parse_rejects_non_json_and_empty():
    for text in ["", "   ", "抱歉，我無法出題", '{"foo": 1}', '{"questions": []}']:
        questions, issues = parse_pasted_questions(text)
        assert questions == [] and issues and issues[0]["index"] is None


def test_parse_repairs_unescaped_latex_backslashes_in_json():
    raw_reply = (
        '{"questions": [{"type": "short_answer", "prompt": "矩陣 `$N \\times N$` 與 `$\\underline{x}$`", '
        '"answer": "第一行\\n第二行：`$\\rho\\sigma^2 + \\frac{1-\\rho}{M}\\sigma^2$`", '
        '"explanation": "保持 `\\\\eta` 不重複跳脫"}]}'
    )
    questions, issues = parse_pasted_questions(raw_reply)
    assert issues == []
    assert len(questions) == 1
    q = questions[0]
    assert q.prompt == r"矩陣 $N \times N$ 與 $\underline{x}$"
    assert "第一行\n第二行" in q.answer
    assert r"$\rho\sigma^2 + \frac{1-\rho}{M}\sigma^2$" in q.answer
    assert "`$" not in q.answer
    assert r"`\eta`" in (q.explanation or "")


def test_unwrap_backtick_math_preserves_inline_code_across_tracks():
    # Prompt rules forbid wrapping $...$ in backticks in both languages.
    assert "NEVER wrap $...$ in backticks" in build_bridge_prompt("t", "c", 1, ["mcq"], language="en")
    assert "不要用反引號" in build_bridge_prompt("t", "c", 1, ["mcq"], language="zh-Hant")

    raw_items = [
        {
            "type": "mcq",
            "prompt": "使用 `softmax(x)` 確保總和為 `$100\\%$`，`$F_1$-score` 與環境變數 `$HOME`。",
            "options": ["`$[0, 1]$`", "`$[-1, 1]$`"],
            "answer": "`$[0, 1]$`",
            "explanation": "區塊公式 `$$a + b$$` 與指令 `echo $1`。",
        },
        {
            "type": "multi_select",
            "prompt": "選出正數",
            "options": ["`$1$`", "`$2$`", "`$-1$`"],
            "answers": ["`$1$`", "`$2$`"],
        },
        {
            "type": "short_essay",
            "prompt": "說明正規化",
            "reference_points": ["`$L_2$` 範數"],
            "rubric": ["提到 `$\\lambda$`"],
        },
    ]

    # Track 1 (Prompt Bridge) and Track 2/3 (Cloud/Local LLM via validate_questions) share the same normalization.
    parsed, issues = parse_pasted_questions(_reply(raw_items))
    assert issues == []
    validated = validate_questions(raw_items, "llm")

    for qs in (parsed, validated):
        assert qs[0].prompt == r"使用 `softmax(x)` 確保總和為 $100\%$，$F_1$-score 與環境變數 `$HOME`。"
        assert qs[0].options == ["$[0, 1]$", "$[-1, 1]$"]
        assert qs[0].answer == "$[0, 1]$"
        assert qs[0].explanation == "區塊公式 $$a + b$$ 與指令 `echo $1`。"
        assert qs[1].options == ["$1$", "$2$", "$-1$"]
        assert qs[1].answers == ["$1$", "$2$"]
        assert qs[2].reference_points == ["$L_2$ 範數"]
        assert qs[2].rubric == [r"提到 $\lambda$"]


def _client_with_note(tmp_path, monkeypatch):
    limiter.store.clear()
    monkeypatch.setattr(qb_domain, "LEGACY_QUESTION_BANK_PATH", tmp_path / "questions.json")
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
        db.add(DBUser(username="local", email="local@mentorion.app", hashed_password="local", is_active=True, created_at="2026-12-08T00:00:00Z"))
        note = DBNote(
            user_id=1, source_doc_id="doc.clustering", file_path="wiki/AI/clustering/index.md",
            title="Clustering", content="Clustering groups unlabeled points.", category="AI / ML", type="new",
            pattern="C", created_at="2026-11-26T00:00:00Z", first_date="2026-11-26",
        )
        db.add(note)
        db.commit()
        note_id = note.id
    finally:
        db.close()
    return TestClient(app), note_id


def test_prompt_and_parse_endpoints(tmp_path, monkeypatch):
    client, note_id = _client_with_note(tmp_path, monkeypatch)
    try:
        res = client.post("/api/quiz/prompt", json={"note_id": note_id, "title": "Clustering", "content": "Clustering groups points.", "count": 4, "question_types": ["mcq", "fill_in_blank"], "language": "en"})
        assert res.status_code == 200
        assert "strictly in English" in res.json()["prompt"]
        res = client.post("/api/quiz/prompt", json={"title": "Clustering", "content": "Clustering groups points.", "language": "en", "prompt_language": "zh-Hant"})
        assert res.status_code == 200 and "一律使用英文" in res.json()["prompt"]
        assert client.post("/api/quiz/prompt", json={"title": "x", "content": "y", "prompt_language": "fr"}).status_code == 422
        assert client.post("/api/quiz/prompt", json={"title": "x", "content": "  "}).status_code == 400

        # Preview: validates but does not save
        res = client.post("/api/quiz/parse", json={"note_id": note_id, "text": _reply(GOOD)})
        assert res.status_code == 200
        assert len(res.json()["questions"]) == 4 and res.json()["added"] == 0
        assert client.get(f"/api/notes/{note_id}/questions").json()["questions"] == []

        # Invalid reply: 422 with per-question issues, nothing saved
        res = client.post("/api/quiz/parse", json={"note_id": note_id, "text": _reply([GOOD[0], {"type": "mcq", "prompt": "x", "options": ["a", "b"], "answer": "c"}]), "save": True})
        assert res.status_code == 422
        assert res.json()["issues"][0] == {"index": 2, "field": "answer", "message": "MCQ answer must match one of the provided options"}
        assert client.get(f"/api/notes/{note_id}/questions").json()["questions"] == []

        # Save: appends to the note's bank; a second save dedups
        res = client.post("/api/quiz/parse", json={"note_id": note_id, "text": _reply(GOOD), "save": True})
        assert res.status_code == 200
        assert res.json()["added"] == 4 and res.json()["skipped"] == 0
        assert len(client.get(f"/api/notes/{note_id}/questions").json()["questions"]) == 4
        res = client.post("/api/quiz/parse", json={"note_id": note_id, "text": _reply(GOOD), "save": True})
        assert res.json()["added"] == 0 and res.json()["skipped"] == 4

        assert client.post("/api/quiz/parse", json={"text": _reply(GOOD), "save": True}).status_code == 400
        assert client.post("/api/quiz/parse", json={"note_id": 999, "text": _reply(GOOD), "save": True}).status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_grade_essay_prompt_endpoint_inline_and_note_id_fallback(tmp_path, monkeypatch):
    client, note_id = _client_with_note(tmp_path, monkeypatch)
    try:
        # 1. Inline context with reference_answer + reference_points
        res_inline = client.post(
            "/api/quiz/grade-essay-prompt",
            json={
                "title": "KL Penalty",
                "content": "KL divergence acts as a brake on policy drift.",
                "prompt": "Why is KL divergence called a brake?",
                "user_answer": "It prevents the policy from drifting too far.",
                "reference_answer": "KL keeps pi close to pi_ref.",
                "reference_points": ["measures drift", "prevents reward hacking"],
                "language": "zh-Hant",
            },
        )
        assert res_inline.status_code == 200
        prompt_zh = res_inline.json()["prompt"]
        assert "Why is KL divergence called a brake?" in prompt_zh
        assert "It prevents the policy from drifting too far." in prompt_zh
        assert "KL keeps pi close to pi_ref." in prompt_zh
        assert "measures drift" in prompt_zh
        assert "prevents reward hacking" in prompt_zh
        assert "0–5 分制" in prompt_zh

        # 2. Blank title/content with note_id -> auto-populates from DBNote
        res_db = client.post(
            "/api/quiz/grade-essay-prompt",
            json={
                "note_id": note_id,
                "prompt": "Explain clustering.",
                "user_answer": "Grouping similar points without labels.",
                "language": "en",
            },
        )
        assert res_db.status_code == 200
        prompt_en = res_db.json()["prompt"]
        assert "Clustering" in prompt_en
        assert "Clustering groups unlabeled points." in prompt_en
        assert "Explain clustering." in prompt_en
        assert "Grouping similar points without labels." in prompt_en
        assert "0–5 Answer Quality" in prompt_en
    finally:
        app.dependency_overrides.clear()


def test_standalone_prompt_parse_and_generate_save(tmp_path, monkeypatch):
    client, _note_id = _client_with_note(tmp_path, monkeypatch)
    try:
        # 1. Prompt generation works without note_id
        res_prompt = client.post(
            "/api/quiz/prompt",
            json={
                "note_id": None,
                "title": "AI / ML",
                "content": "K-means partitions points into k clusters.",
                "count": 4,
                "question_types": ["mcq", "fill_in_blank"],
                "language": "en",
            },
        )
        assert res_prompt.status_code == 200
        assert "K-means partitions points into k clusters." in res_prompt.json()["prompt"]

        # 2. Parse + save as standalone questions persists with category and empty note_ids
        res_save = client.post(
            "/api/quiz/parse",
            json={
                "note_id": None,
                "standalone": True,
                "category": "AI / ML",
                "text": _reply(GOOD),
                "save": True,
            },
        )
        assert res_save.status_code == 200
        body = res_save.json()
        assert body["added"] == 4 and body["skipped"] == 0
        assert all(q["id"].startswith("q_standalone_") for q in body["questions"])
        assert all(q["note_ids"] == [] and q["owner_note_id"] is None for q in body["questions"])
        assert all(q["category"] == "AI / ML" for q in body["questions"])

        # 3. Second save deduplicates against existing standalone questions
        res_dup = client.post(
            "/api/quiz/parse",
            json={"standalone": True, "category": "AI / ML", "text": _reply(GOOD), "save": True},
        )
        assert res_dup.status_code == 200
        assert res_dup.json()["added"] == 0 and res_dup.json()["skipped"] == 4

        # 4. Missing both note_id and standalone=True still rejects with 400
        res_bad = client.post("/api/quiz/parse", json={"text": _reply(GOOD), "save": True})
        assert res_bad.status_code == 400

        # 5. Direct /api/quiz/generate with save_standalone=True persists standalone questions
        from backend.app.api.v1.routers import quiz as quiz_router

        monkeypatch.setattr(
            quiz_router,
            "generate_questions_via_function_calling",
            lambda **kwargs: parse_pasted_questions(
                _reply(
                    [
                        {
                            "type": "mcq",
                            "prompt": "What minimizes within-cluster variance?",
                            "options": ["K-means", "PCA"],
                            "answer": "K-means",
                        }
                    ]
                )
            )[0],
        )
        res_gen = client.post(
            "/api/quiz/generate",
            json={
                "title": "Clustering",
                "content": "K-means minimizes within-cluster variance.",
                "count": 1,
                "question_types": ["mcq"],
                "save_standalone": True,
                "category": "AI / ML",
            },
        )
        assert res_gen.status_code == 200
        gen_qs = res_gen.json()["questions"]
        assert len(gen_qs) == 1
        assert gen_qs[0]["id"].startswith("q_standalone_")
        assert gen_qs[0]["note_ids"] == []
        assert gen_qs[0]["category"] == "AI / ML"
    finally:
        app.dependency_overrides.clear()
