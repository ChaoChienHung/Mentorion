"""In-app User Guide loader & Tri-Track Help LLM prompt/answer domain logic.

Single Source of Truth:
- `docs/guide/user-guide.md` is read live for the in-app Info viewer,
  Prompt Bridge (`build_help_prompt`), and Cloud/Local LLM (`answer_help_question`).
"""

from __future__ import annotations

from pathlib import Path
from typing import Optional, Tuple

from ..core.llm import get_active_provider

REPO_ROOT = Path(__file__).resolve().parents[3]
USER_GUIDE_REL_PATH = "docs/guide/user-guide.md"
USER_GUIDE_PATH = REPO_ROOT / USER_GUIDE_REL_PATH


def load_user_guide() -> Tuple[str, str, str]:
    """Return `(title, relative_path, markdown_content)` from `docs/guide/user-guide.md`."""
    if not USER_GUIDE_PATH.is_file():
        raise FileNotFoundError(f"User guide not found at {USER_GUIDE_PATH}")
    content = USER_GUIDE_PATH.read_text(encoding="utf-8")
    title = "Mentorion User Guide"
    for line in content.splitlines():
        stripped = line.strip()
        if stripped.startswith("# "):
            title = stripped[2:].strip()
            break
    return title, USER_GUIDE_REL_PATH, content


def build_help_prompt(question: str, doc_content: Optional[str] = None) -> str:
    """Assemble the canonical Help prompt (full user guide + user question).

    Shared across all three tracks: Prompt Bridge, Cloud LLM API, and Local LLM.
    """
    cleaned_q = question.strip()
    if not cleaned_q:
        raise ValueError("Question must not be empty")
    if doc_content is None:
        _, _, doc_content = load_user_guide()

    return (
        "你是 Mentorion 學習系統的官方使用手冊助手。\n"
        "請嚴格依據下方〈Mentorion 使用手冊〉的規則回答使用者的問題：\n"
        "- 使用與使用者問題相同的語言回覆，條理清楚、精簡實用。\n"
        "- 若手冊中未提及相關規則或功能，請直接說明手冊未記載，不要自行臆測。\n\n"
        "=== Mentorion 使用手冊（SSOT） ===\n"
        f"{doc_content.strip()}\n"
        "=== 使用手冊結束 ===\n\n"
        f"使用者問題：\n{cleaned_q}\n"
    )


def answer_help_question(
    question: str,
    *,
    provider: Optional[str] = None,
    model: Optional[str] = None,
) -> Tuple[str, str, str]:
    """Answer a user question via the active Cloud or Local LLM provider."""
    prompt = build_help_prompt(question)
    llm = get_active_provider(provider_override=provider)
    answer = llm.generate_text(prompt, temperature=0.2, model=model)
    return answer.strip(), llm.provider_id, llm.get_model_name(model)
