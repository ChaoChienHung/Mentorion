"""Mocked tests for Note AI Structuring (Prompt Bridge, parser, LLM tool calling, and endpoints)."""
import json

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.api.v1.dependencies import limiter
from backend.app.core.config import settings
from backend.app.core.llm.base import (
    BaseLLMProvider,
    LLMNotConfiguredError,
    ProviderCapabilities,
    ToolCallResult,
)
from backend.app.db.base import Base
from backend.app.db.dependency import get_db
from backend.app.db.models import Note as DBNote, User as DBUser
from backend.app.domain import note_synthesizer, question_bank as qb_domain
from backend.app.domain.note_synthesizer import (
    build_note_bridge_prompt,
    generate_structured_note_via_llm,
    parse_pasted_note,
)
from backend.app.main import app


class _MockProvider(BaseLLMProvider):
    provider_id = "mock"
    display_name = "Mock"
    capabilities = ProviderCapabilities(function_calling=True, web_search=False)

    def __init__(self, args_to_return):
        self.args_to_return = args_to_return
        self.calls = []

    def is_configured(self) -> bool:
        return True

    def get_model_name(self, override=None) -> str:
        return override or "mock-model"

    def call_tool(self, prompt, tools, allowed_tool_names=None, temperature=0.2, model=None):
        self.calls.append({"prompt": prompt, "tools": tools, "allowed": allowed_tool_names})
        return ToolCallResult(name="submit_structured_note", args=self.args_to_return)

    def generate_text(self, prompt, temperature=0.3, model=None):
        return ""


def test_build_note_bridge_prompt_without_questions_and_empty_material():
    prompt_en = build_note_bridge_prompt(
        source_material="",
        title_hint="Attention",
        category_hint="AI / Transformers",
        include_questions=False,
        language="en",
        rules_lang="en",
    )
    assert "above discussion" in prompt_en
    assert "->" in prompt_en
    assert "````markdown" in prompt_en
    assert "Do NOT include quiz questions" in prompt_en
    assert "mentorion-questions" not in prompt_en
    assert "Attention" in prompt_en
    assert "AI / Transformers" in prompt_en

    prompt_zh = build_note_bridge_prompt(
        source_material="QKV scaled dot-product attention",
        include_questions=False,
        language="zh-Hant",
        rules_lang="zh-Hant",
    )
    assert "原始資料" in prompt_zh
    assert "QKV scaled dot-product attention" in prompt_zh
    assert "->" in prompt_zh
    assert "````markdown" in prompt_zh
    assert "請勿在回覆中附加測驗題" in prompt_zh
    assert "mentorion-questions" not in prompt_zh


def test_build_note_bridge_prompt_with_questions_and_independent_prompt_language():
    prompt = build_note_bridge_prompt(
        source_material="K-means iteratively assigns points to nearest centroids.",
        include_questions=True,
        question_count=4,
        question_types=["mcq", "multi_select", "fill_in_blank"],
        difficulty=3,
        language="zh-Hant",
        question_language="en",
        rules_lang="zh-Hant",
    )
    assert "<!-- mentorion-questions -->" in prompt
    assert "剛整理完成的筆記內容" in prompt
    assert "根據下方的學習筆記" not in prompt
    assert "接著出 4 題" in prompt
    assert "筆記標題、內文與小節一律使用繁體中文" in prompt
    assert "所有題目、選項、空格答案、答案、評分標準、參考要點與解析，一律使用英文" in prompt
    assert '"multi_select"' in prompt
    assert '"blanks"' in prompt
    assert "目標難度：5 顆星中的 3 顆" in prompt

    prompt_en_rules = build_note_bridge_prompt(
        source_material="K-means",
        include_questions=True,
        question_count=2,
        question_types=["mcq"],
        language="en",
        question_language="zh-Hant",
        rules_lang="en",
    )
    assert "just synthesized above" in prompt_en_rules
    assert "from the study note below" not in prompt_en_rules
    assert "strictly in Traditional Chinese" in prompt_en_rules


def test_parse_pasted_note_pure_markdown_with_latex_and_code():
    reply = """---
title: "Scaled Dot-Product Attention"
category: "AI / Transformers"
---

# Scaled Dot-Product Attention

We scale by $\\sqrt{d_k}$ because large $d_k$ -> large dot-product variance -> softmax saturation -> vanishing gradients.

```python
import math
score = (q @ k.T) / math.sqrt(d_k)
```
"""
    result, issues = parse_pasted_note(reply)
    assert issues == []
    assert result is not None
    assert result.title == "Scaled Dot-Product Attention"
    assert result.category == "AI / Transformers"
    assert result.questions == []
    assert "\\sqrt{d_k}" in result.content
    assert "```python" in result.content


def test_parse_pasted_note_four_backtick_wrapper_with_chatter_code_and_questions():
    questions_json = json.dumps(
        {
            "questions": [
                {
                    "type": "mcq",
                    "difficulty": 2,
                    "prompt": "Why divide by sqrt(d_k)?",
                    "options": ["Reduce variance", "Increase bias"],
                    "answer": "Reduce variance",
                    "explanation": "Keeps softmax gradients healthy.",
                },
                {
                    "type": "multi_select",
                    "difficulty": 3,
                    "prompt": "Select all true statements.",
                    "options": ["Uses Q, K, V", "O(n^2) attention", "Has no matrix multiply"],
                    "answers": ["Uses Q, K, V", "O(n^2) attention"],
                },
                {
                    "type": "fill_in_blank",
                    "prompt": "Attention outputs a weighted sum of {{values}}.",
                },
                {
                    "type": "true_false",
                    "prompt": "Self-attention is permutation equivariant without positional encodings.",
                    "answer": "true",
                },
            ]
        },
        ensure_ascii=False,
        indent=2,
    )
    reply = (
        "好的，這是我為您整理的筆記與題目：\n\n"
        "````markdown\n"
        "---\n"
        'title: "Self-Attention 機制"\n'
        'category: "AI / NLP"\n'
        "---\n\n"
        "# Self-Attention 機制\n\n"
        "```python\n"
        "attn = softmax(q @ k.T)\n"
        "```\n\n"
        "<!-- mentorion-questions -->\n"
        "```json\n"
        f"{questions_json}\n"
        "```\n"
        "````\n\n"
        "希望對你有幫助！"
    )
    result, issues = parse_pasted_note(reply)
    assert issues == []
    assert result is not None
    assert result.title == "Self-Attention 機制"
    assert result.category == "AI / NLP"
    assert "```python" in result.content
    assert "mentorion-questions" not in result.content
    assert '"questions"' not in result.content
    assert [q.type for q in result.questions] == ["mcq", "multi_select", "fill_in_blank", "true_false"]
    assert all(q.source == "llm" for q in result.questions)
    assert result.questions[2].blanks == ["values"]
    assert result.questions[3].answer is True


def test_parse_pasted_note_trailing_json_fallback_vs_regular_json_example():
    # Regular JSON code example inside note body should NOT be treated as questions
    note_with_json_example = """---
title: "API Payload"
category: "Backend"
---

# API Payload

Example payload:

```json
{"name": "mentorion", "version": 1}
```
"""
    res_plain, issues_plain = parse_pasted_note(note_with_json_example)
    assert issues_plain == []
    assert res_plain is not None
    assert res_plain.questions == []
    assert '"mentorion"' in res_plain.content

    # Trailing questions JSON without sentinel should be extracted
    note_with_trailing_qs = """---
title: "Hashing"
category: "CS"
---

# Hashing

Maps keys to buckets.

```json
{"questions": [{"type": "true_false", "prompt": "Hash collisions are impossible.", "answer": false}]}
```
"""
    res_q, issues_q = parse_pasted_note(note_with_trailing_qs)
    assert issues_q == []
    assert res_q is not None
    assert len(res_q.questions) == 1
    assert '"questions"' not in res_q.content


def test_parse_pasted_note_json_object_and_h1_inference_and_errors():
    # JSON object fallback
    res_json, issues_json = parse_pasted_note(
        json.dumps(
            {
                "title": "Binary Search",
                "category": "Algorithms",
                "content": "# Binary Search\n\n$O(\\log n)$ search.",
                "questions": [{"type": "true_false", "prompt": "Requires sorted array.", "answer": True}],
            }
        )
    )
    assert issues_json == []
    assert res_json is not None
    assert res_json.title == "Binary Search"
    assert len(res_json.questions) == 1

    # Missing frontmatter -> infer title from # Heading + warning
    res_h1, issues_h1 = parse_pasted_note("# Gradient Descent\n\nStep along $-\\nabla L$.")
    assert issues_h1 == []
    assert res_h1 is not None
    assert res_h1.title == "Gradient Descent"
    assert res_h1.category == "General"
    assert res_h1.warnings

    # Empty / missing title / invalid question
    assert parse_pasted_note("   ")[1][0]["field"] == ""
    _, title_issues = parse_pasted_note("Just a paragraph with no heading or frontmatter.")
    assert any(i["field"] == "title" for i in title_issues)

    bad_q_reply = (
        "---\ntitle: \"X\"\n---\n\nBody\n\n<!-- mentorion-questions -->\n"
        '```json\n{"questions": [{"type": "mcq", "prompt": "Q?", "options": ["a", "b"], "answer": "c"}]}\n```'
    )
    bad_res, bad_issues = parse_pasted_note(bad_q_reply)
    assert bad_res is None
    assert any(i["index"] == 1 and i["field"] == "answer" for i in bad_issues)


def test_generate_structured_note_via_llm_mocked():
    provider_no_q = _MockProvider(
        {
            "title": "K-Means Clustering",
            "category": "AI / Unsupervised",
            "content": "# K-Means\n\nMinimize within-cluster variance.",
        }
    )
    res_no_q = generate_structured_note_via_llm(
        source_material="K-means minimizes SSE.",
        include_questions=False,
        language="en",
        provider=provider_no_q,
    )
    assert res_no_q.title == "K-Means Clustering"
    assert res_no_q.questions == []
    tool_params = provider_no_q.calls[0]["tools"][0].parameters
    assert "questions" not in tool_params["properties"]

    provider_with_q = _MockProvider(
        {
            "title": "K-Means Clustering",
            "category": "AI / Unsupervised",
            "content": "# K-Means\n\nMinimize within-cluster variance.",
            "questions": [
                {
                    "type": "mcq",
                    "difficulty": 2,
                    "prompt": "What does K-means minimize?",
                    "options": ["Within-cluster SSE", "Cross-entropy"],
                    "answer": "Within-cluster SSE",
                }
            ],
        }
    )
    res_with_q = generate_structured_note_via_llm(
        source_material="K-means minimizes SSE.",
        include_questions=True,
        question_count=1,
        question_types=["mcq"],
        language="en",
        provider=provider_with_q,
    )
    assert len(res_with_q.questions) == 1
    assert res_with_q.questions[0].source == "llm"
    assert "questions" in provider_with_q.calls[0]["tools"][0].parameters["properties"]


def _client_with_isolated_storage(tmp_path, monkeypatch):
    limiter.store.clear()
    lib_dir = tmp_path / "library"
    lib_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))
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
        db.commit()
    finally:
        db.close()
    return TestClient(app), Session, lib_dir


def test_library_note_ai_endpoints_and_save_with_questions(tmp_path, monkeypatch):
    client, Session, lib_dir = _client_with_isolated_storage(tmp_path, monkeypatch)
    try:
        # 1. ai-prompt works even with empty material and without API key
        prompt_res = client.post(
            "/api/library/notes/ai-prompt",
            json={
                "source_material": "",
                "include_questions": True,
                "question_count": 3,
                "question_types": ["mcq", "short_answer"],
                "language": "zh-Hant",
                "prompt_language": "zh-Hant",
            },
        )
        assert prompt_res.status_code == 200
        assert "<!-- mentorion-questions -->" in prompt_res.json()["prompt"]
        assert "````markdown" in prompt_res.json()["prompt"]
        assert "剛整理完成的筆記內容" in prompt_res.json()["prompt"]

        prompt_split_lang = client.post(
            "/api/library/notes/ai-prompt",
            json={
                "source_material": "",
                "include_questions": True,
                "question_count": 2,
                "question_types": ["mcq"],
                "language": "zh-Hant",
                "question_language": "en",
                "prompt_language": "zh-Hant",
            },
        )
        assert prompt_split_lang.status_code == 200
        assert "一律使用英文" in prompt_split_lang.json()["prompt"]
        assert "筆記標題、內文與小節一律使用繁體中文" in prompt_split_lang.json()["prompt"]

        # 2. ai-parse valid & invalid
        valid_reply = (
            "````markdown\n---\ntitle: \"PCA 主成分分析\"\ncategory: \"AI / Math\"\n---\n\n"
            "# PCA\n\nMaximize projected variance.\n\n"
            "<!-- mentorion-questions -->\n"
            '```json\n{"questions": [{"type": "true_false", "prompt": "PCA is unsupervised.", "answer": true}]}\n```\n'
            "````"
        )
        parse_ok = client.post("/api/library/notes/ai-parse", json={"text": valid_reply})
        assert parse_ok.status_code == 200
        parsed_body = parse_ok.json()
        assert parsed_body["title"] == "PCA 主成分分析"
        assert len(parsed_body["questions"]) == 1

        parse_bad = client.post("/api/library/notes/ai-parse", json={"text": "   "})
        assert parse_bad.status_code == 422
        assert parse_bad.json()["code"] == "validation_error"
        assert parse_bad.json()["issues"]

        # 3. ai-generate: 400 on blank material
        assert client.post("/api/library/notes/ai-generate", json={"source_material": "  "}).status_code == 400

        # 3b. ai-generate: 503 when no provider configured
        def _raise_not_configured():
            raise LLMNotConfiguredError("No LLM configured")

        monkeypatch.setattr(note_synthesizer, "require_active_provider", _raise_not_configured)
        assert (
            client.post("/api/library/notes/ai-generate", json={"source_material": "Some notes"}).status_code == 503
        )

        # 3c. ai-generate: 200 with mocked provider
        mock_provider = _MockProvider(
            {
                "title": "PCA Overview",
                "category": "AI / Math",
                "content": "# PCA Overview\n\nEigen-decomposition of covariance.",
                "questions": [
                    {
                        "type": "short_answer",
                        "prompt": "What matrix does PCA diagonalize?",
                        "answer": "Covariance matrix",
                    }
                ],
            }
        )
        monkeypatch.setattr(note_synthesizer, "require_active_provider", lambda: mock_provider)
        gen_ok = client.post(
            "/api/library/notes/ai-generate",
            json={
                "source_material": "PCA diagonalizes the covariance matrix.",
                "include_questions": True,
                "question_count": 1,
                "question_types": ["short_answer"],
                "language": "en",
            },
        )
        assert gen_ok.status_code == 200
        assert gen_ok.json()["title"] == "PCA Overview"
        assert len(gen_ok.json()["questions"]) == 1

        # 4. POST /api/library/notes persists .md file, DBNote, and questions to questions.json
        create_res = client.post(
            "/api/library/notes",
            json={
                "title": parsed_body["title"],
                "category": parsed_body["category"],
                "content": parsed_body["content"],
                "questions": parsed_body["questions"],
            },
        )
        assert create_res.status_code == 201
        created = create_res.json()
        assert created["questions_added"] == 1
        assert created["questions_skipped"] == 0
        assert (lib_dir / "pca-主成分分析.md").is_file()

        bank_qs = client.get(f"/api/notes/{created['id']}/questions").json()["questions"]
        assert len(bank_qs) == 1
        assert bank_qs[0]["prompt"] == "PCA is unsupervised."

        db = Session()
        try:
            db_note = db.query(DBNote).filter(DBNote.id == created["id"]).first()
            assert db_note is not None
            assert len(db_note.question_ids) == 1
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_note_ai_prompt_includes_custom_instructions_and_question_options(tmp_path, monkeypatch):
    client, _Session, _lib_dir = _client_with_isolated_storage(tmp_path, monkeypatch)
    try:
        prompt_text = note_synthesizer.build_note_bridge_prompt(
            source_material="",
            title_hint="Memory Hierarchy",
            category_hint="Systems / Architecture",
            include_questions=True,
            question_count=12,
            question_types=("mcq", "fill_in_blank", "short_answer"),
            difficulty=4,
            language="zh-Hant",
            question_language="en",
            rules_lang="zh-Hant",
            custom_instructions="重點補充 L1/L2 cache coherence 比較表格",
        )
        assert "額外整理要求：重點補充 L1/L2 cache coherence 比較表格" in prompt_text
        assert "12 題" in prompt_text
        assert "difficulty" in prompt_text

        res = client.post(
            "/api/library/notes/ai-prompt",
            json={
                "source_material": "",
                "title_hint": "Memory Hierarchy",
                "category_hint": "Systems / Architecture",
                "include_questions": True,
                "question_count": 30,
                "question_types": ["mcq", "fill_in_blank", "short_answer"],
                "difficulty": 4,
                "language": "zh-Hant",
                "question_language": "en",
                "prompt_language": "zh-Hant",
                "custom_instructions": "重點補充 L1/L2 cache coherence 比較表格",
            },
        )
        assert res.status_code == 200
        api_prompt = res.json()["prompt"]
        assert "額外整理要求：重點補充 L1/L2 cache coherence 比較表格" in api_prompt
        assert "30 題" in api_prompt
    finally:
        app.dependency_overrides.clear()


def test_existing_categories_injected_into_prompt_and_llm_api(tmp_path, monkeypatch):
    # Direct unit test: deduplicates case-insensitively, excludes General, and instructs verbatim reuse
    prompt_zh = build_note_bridge_prompt(
        existing_categories=["General", "AI / Reinforcement Learning", "ai / reinforcement learning", "CS / Systems"],
        rules_lang="zh-Hant",
    )
    assert "分類一致性規範" in prompt_zh
    assert "`AI / Reinforcement Learning`, `CS / Systems`" in prompt_zh
    assert "`General`" not in prompt_zh

    prompt_en = build_note_bridge_prompt(
        existing_categories=["General", "AI / Reinforcement Learning", "CS / Systems"],
        rules_lang="en",
    )
    assert "Category Taxonomy Reuse" in prompt_en
    assert "`AI / Reinforcement Learning`, `CS / Systems`" in prompt_en
    assert "`General`" not in prompt_en

    mock_provider = _MockProvider(
        {
            "title": "DAPO Policy Optimization",
            "category": "AI / Reinforcement Learning",
            "content": "# DAPO\n\nClip-Higher + dynamic sampling.",
        }
    )
    generate_structured_note_via_llm(
        source_material="DAPO removes KL penalty and uses clip-higher.",
        existing_categories=["AI / Reinforcement Learning", "General", "CS / Systems"],
        provider=mock_provider,
    )
    sent_prompt = mock_provider.calls[0]["prompt"]
    assert "`AI / Reinforcement Learning`, `CS / Systems`" in sent_prompt
    assert "`General`" not in sent_prompt

    # Endpoint test: seeds DBNote rows and verifies frequency-desc injection on both endpoints
    client, Session, _lib_dir = _client_with_isolated_storage(tmp_path, monkeypatch)
    try:
        db = Session()
        try:
            user = db.query(DBUser).first()
            uid = user.id if user else 1
            for idx, cat in enumerate(
                [
                    "CS / System Design",
                    "AI / Reinforcement Learning",
                    "AI / Reinforcement Learning",
                    "General",
                    "  ",
                ]
            ):
                db.add(
                    DBNote(
                        user_id=uid,
                        source_doc_id=f"mentorion.seed_{idx}",
                        title=f"Seed {idx}",
                        content="Seed body",
                        category=cat,
                        first_date="2026-12-15",
                        created_at="2026-12-15T00:00:00Z",
                    )
                )
            db.commit()
        finally:
            db.close()

        prompt_res = client.post(
            "/api/library/notes/ai-prompt",
            json={"source_material": "", "language": "zh-Hant", "prompt_language": "zh-Hant"},
        )
        assert prompt_res.status_code == 200
        prompt_body = prompt_res.json()["prompt"]
        assert "`AI / Reinforcement Learning`, `CS / System Design`" in prompt_body
        assert "`General`" not in prompt_body

        endpoint_provider = _MockProvider(
            {
                "title": "GRPO",
                "category": "AI / Reinforcement Learning",
                "content": "# GRPO\n\nGroup relative policy optimization.",
            }
        )
        monkeypatch.setattr(note_synthesizer, "require_active_provider", lambda: endpoint_provider)
        gen_res = client.post(
            "/api/library/notes/ai-generate",
            json={"source_material": "GRPO optimizes group relative rewards without a critic."},
        )
        assert gen_res.status_code == 200
        assert (
            "`AI / Reinforcement Learning`, `CS / System Design`"
            in endpoint_provider.calls[0]["prompt"]
        )
        assert "`General`" not in endpoint_provider.calls[0]["prompt"]
    finally:
        app.dependency_overrides.clear()


class _GroundedMockProvider(_MockProvider):
    capabilities = ProviderCapabilities(function_calling=True, web_search=True)

    def __init__(self, args_to_return, grounded_text="", raise_on_search=False):
        super().__init__(args_to_return)
        self.grounded_text = grounded_text
        self.raise_on_search = raise_on_search
        self.search_prompts = []

    def search_web_grounded(self, prompt, temperature=0.3, model=None):
        from backend.app.core.llm.base import GroundedSearchResult, WebSource

        self.search_prompts.append(prompt)
        if self.raise_on_search:
            raise RuntimeError("search quota exceeded")
        return GroundedSearchResult(
            text=self.grounded_text,
            sources=[WebSource(title="Paper", url="https://example.org/paper")],
        )


_NOTE_ARGS = {"title": "Adam", "category": "AI / Optimization", "content": "# Adam\n\nbody"}


def test_bridge_prompt_fact_check_rules_toggle():
    zh = build_note_bridge_prompt(source_material="Adam 由 Hinton 於 2014 提出", language="zh-Hant")
    assert "事實查核" in zh and "上網查證" in zh and "## 查核與勘誤" in zh and "（待查證）" in zh
    en = build_note_bridge_prompt(source_material="x", language="en")
    assert "Fact-Checking" in en and "search the web to verify" in en
    off = build_note_bridge_prompt(source_material="x", language="en", fact_check=False)
    assert "Fact-Checking" not in off


def test_llm_api_fact_check_grounded_two_stage_and_fallbacks():
    # Grounded provider finds issues -> report + sources injected into structuring prompt.
    prov = _GroundedMockProvider(_NOTE_ARGS, grounded_text="Hinton -> Kingma & Ba -> arXiv 1412.6980")
    res = generate_structured_note_via_llm(source_material="Adam by Hinton", language="zh-Hant", provider=prov)
    assert len(prov.search_prompts) == 1 and "Adam by Hinton" in prov.search_prompts[0]
    prompt = prov.calls[0]["prompt"]
    assert "Kingma & Ba" in prompt and "https://example.org/paper" in prompt and "## 查核與勘誤" in prompt
    assert any("網路查核" in w for w in res.warnings)

    # NO_ISSUES -> no warning, prompt states no issues.
    prov_ok = _GroundedMockProvider(_NOTE_ARGS, grounded_text="NO_ISSUES")
    res_ok = generate_structured_note_via_llm(source_material="ok", language="en", provider=prov_ok)
    assert res_ok.warnings == [] and "found no factual issues" in prov_ok.calls[0]["prompt"]

    # Search failure is non-fatal.
    prov_err = _GroundedMockProvider(_NOTE_ARGS, raise_on_search=True)
    res_err = generate_structured_note_via_llm(source_material="ok", language="zh-Hant", provider=prov_err)
    assert res_err.title == "Adam" and any("失敗" in w for w in res_err.warnings)

    # Provider without web search -> prior-knowledge only warning; fact_check=False -> nothing.
    prov_plain = _MockProvider(_NOTE_ARGS)
    res_plain = generate_structured_note_via_llm(source_material="ok", language="en", provider=prov_plain)
    assert any("no web search" in w for w in res_plain.warnings)
    prov_off = _GroundedMockProvider(_NOTE_ARGS, grounded_text="issue")
    res_off = generate_structured_note_via_llm(
        source_material="ok", language="en", provider=prov_off, fact_check=False
    )
    assert prov_off.search_prompts == [] and res_off.warnings == []
    assert "Fact-Checking" not in prov_off.calls[0]["prompt"]


def test_note_ai_prompt_supports_multi_select_difficulties(tmp_path, monkeypatch):
    client, _Session, _lib_dir = _client_with_isolated_storage(tmp_path, monkeypatch)
    try:
        res = client.post(
            "/api/library/notes/ai-prompt",
            json={
                "source_material": "Policy iteration alternates evaluation and improvement.",
                "include_questions": True,
                "question_count": 4,
                "question_types": ["mcq"],
                "difficulties": [3, 5],
                "language": "zh-Hant",
                "prompt_language": "zh-Hant",
            },
        )
        assert res.status_code == 200
        assert "目標難度：僅出 3, 5 星難度的題目" in res.json()["prompt"]
    finally:
        app.dependency_overrides.clear()
