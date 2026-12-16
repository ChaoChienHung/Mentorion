"""In-app Help documentation and Tri-Track Help LLM endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ....core.llm import LLMNotConfiguredError
from ....domain.help_assistant import (
    USER_GUIDE_REL_PATH,
    answer_help_question,
    build_help_prompt,
    load_user_guide,
)
from ....schemas.help import (
    HelpAskRequest,
    HelpAskResponse,
    HelpDocResponse,
    HelpPromptResponse,
)

router = APIRouter()


@router.get("/help/doc", response_model=HelpDocResponse)
def get_help_doc():
    """Return the canonical Mentorion User Guide Markdown document."""
    try:
        title, rel_path, content = load_user_guide()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return HelpDocResponse(title=title, path=rel_path, content=content)


@router.post("/help/ask-prompt", response_model=HelpPromptResponse)
def generate_help_prompt(payload: HelpAskRequest):
    """Prompt Bridge: combine the full user guide with the user's question for external LLMs."""
    try:
        prompt = build_help_prompt(payload.question)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return HelpPromptResponse(
        prompt=prompt,
        doc_path=USER_GUIDE_REL_PATH,
        question=payload.question.strip(),
    )


@router.post("/help/ask", response_model=HelpAskResponse)
def ask_help_llm(payload: HelpAskRequest):
    """Answer a user question grounded in the user guide via Cloud LLM API or Local LLM."""
    try:
        answer, provider_id, model_name = answer_help_question(
            payload.question,
            provider=payload.provider,
            model=payload.model,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except LLMNotConfiguredError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"LLM request failed: {exc}") from exc
    return HelpAskResponse(answer=answer, provider=provider_id, model=model_name)
