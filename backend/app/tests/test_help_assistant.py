from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.core.llm import LLMNotConfiguredError
from backend.app.domain import help_assistant
from backend.app.main import app

client = TestClient(app)


class _DummyProvider:
    def __init__(self, provider_id: str, model_name: str, reply: str):
        self.provider_id = provider_id
        self._model_name = model_name
        self._reply = reply
        self.last_prompt: str | None = None

    def get_model_name(self, override=None):
        return override or self._model_name

    def generate_text(self, prompt: str, temperature: float = 0.3, model=None) -> str:
        self.last_prompt = prompt
        return self._reply


def test_get_help_doc_returns_user_guide():
    res = client.get("/api/help/doc")
    assert res.status_code == 200
    body = res.json()
    assert body["path"] == "docs/guide/user-guide.md"
    assert "Mentorion" in body["title"]
    assert "25" in body["content"]
    assert "Daily Study Mode" in body["content"]


def test_help_ask_prompt_embeds_full_doc_and_question():
    q = "Practice 要做幾題才算 Daily Mode？"
    res = client.post("/api/help/ask-prompt", json={"question": q})
    assert res.status_code == 200
    body = res.json()
    assert body["doc_path"] == "docs/guide/user-guide.md"
    assert body["question"] == q
    assert "=== Mentorion 使用手冊（SSOT） ===" in body["prompt"]
    assert q in body["prompt"]
    assert "必修／鞏固學分" in body["prompt"]


def test_help_ask_uses_cloud_or_local_provider(monkeypatch):
    dummy = _DummyProvider("local", "llama3.1", "單次完成 >= 25 題的 Practice 可獲得 1 pt 選修推進學分。")
    monkeypatch.setattr(help_assistant, "get_active_provider", lambda provider_override=None: dummy)

    res = client.post(
        "/api/help/ask",
        json={"question": "Practice 怎麼計分？", "provider": "local"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["provider"] == "local"
    assert body["model"] == "llama3.1"
    assert "25" in body["answer"]
    assert dummy.last_prompt is not None
    assert "Practice 怎麼計分？" in dummy.last_prompt


def test_help_ask_returns_400_when_unconfigured(monkeypatch):
    def _raise_unconfigured(provider_override=None):
        raise LLMNotConfiguredError("No LLM provider configured")

    monkeypatch.setattr(help_assistant, "get_active_provider", _raise_unconfigured)
    res = client.post("/api/help/ask", json={"question": "Hello?"})
    assert res.status_code == 400
