"""Schemas for in-app User Guide viewer and Tri-Track Help LLM assistant."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field


class HelpDocResponse(BaseModel):
    title: str
    path: str
    content: str


class HelpAskRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    provider: Optional[str] = None
    model: Optional[str] = None


class HelpPromptResponse(BaseModel):
    prompt: str
    doc_path: str
    question: str


class HelpAskResponse(BaseModel):
    answer: str
    provider: str
    model: str
