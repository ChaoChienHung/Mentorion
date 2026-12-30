"""API v1 router aggregator. Sub-routers live under `backend/app/api/v1/routers/`."""
from __future__ import annotations

from fastapi import APIRouter

from .dependencies import note_service  # re-exported for test monkeypatching
from .routers import auth, coach, help as help_router, highlights, library, quick_notes, quiz, resources, scrape, sync, tasks
from .routers.helpers import _sync_study_completions_for_user  # re-exported for main.py

router = APIRouter()
router.include_router(auth.router)
router.include_router(scrape.router)
router.include_router(tasks.router)
router.include_router(library.router)
router.include_router(quiz.router)
router.include_router(coach.router)
router.include_router(resources.router)
router.include_router(help_router.router)
router.include_router(quick_notes.router)
router.include_router(highlights.router)
router.include_router(sync.router)

__all__ = ["router", "_sync_study_completions_for_user", "note_service"]
