# -------
# FastAPI
# -------
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware

# -------
# Routers
# -------
from .api.v1.dependencies import rate_limit
from .core.etag import JsonEtagMiddleware
from .core.errors import register_error_handlers
from .api.v1.routes import _sync_study_completions_for_user, router as v1_router

# --------
# Database
# --------
from .db.base import Base
from .db.session import SessionLocal, engine

def _backfill_study_completions():
    """Idempotently copy any pre-existing completed tasks into `study_completions`."""
    db = SessionLocal()
    try:
        _sync_study_completions_for_user(db, None)
    finally:
        db.close()

def _run_fsrs_migrations():
    """SM-2 era -> FSRS-5 conversions (ratings, question / note memory, graduated notes); idempotent."""
    from .domain.fsrs_migration import run_fsrs_migrations

    db = SessionLocal()
    try:
        run_fsrs_migrations(db)
    finally:
        db.close()


def _run_tag_migration():
    """Folder-like categories -> tags; runs once."""
    from .domain.tag_migration import run_tag_migration

    db = SessionLocal()
    try:
        run_tag_migration(db)
    finally:
        db.close()


def _ensure_sqlite_columns():
    """Lightweight non-destructive migration adding missing columns to existing SQLite tables."""
    from sqlalchemy import text

    expected_tables = {
        "notes": {
            "user_id": "INTEGER NOT NULL DEFAULT 1",
            "source_id": "INTEGER",
            "source_doc_id": "VARCHAR",
            "file_path": "VARCHAR",
            "question_ids": "JSON DEFAULT '[]'",
            "last_reviewed_at": "VARCHAR",
            "next_review_date": "VARCHAR",
            "stability": "FLOAT",
            "difficulty": "FLOAT",
            "status": "VARCHAR NOT NULL DEFAULT 'active'",
            "tags": "JSON NOT NULL DEFAULT '[]'",
        },
        "questions": {
            "tags": "JSON NOT NULL DEFAULT '[]'",
            "status": "VARCHAR NOT NULL DEFAULT 'active'",
        },
        "question_mastery": {
            "stability": "FLOAT",
            "difficulty": "FLOAT",
        },
        "question_attempts": {
            "prev_stability": "FLOAT",
            "prev_difficulty": "FLOAT",
            "prev_practiced_at": "VARCHAR",
        },
        "journal_events": {
            "user_id": "INTEGER NOT NULL DEFAULT 1",
        },
        "note_resources": {
            "note_id": "INTEGER",
            "topic": "VARCHAR",
            "source_type": "VARCHAR NOT NULL DEFAULT 'web'",
            "relevance_note": "VARCHAR NOT NULL DEFAULT ''",
            "summary": "VARCHAR",
        },
        "study_completions": {
            "tags": "JSON NOT NULL DEFAULT '[]'",
            "questions_answered": "INTEGER NOT NULL DEFAULT 0",
        },
    }
    with engine.begin() as conn:
        for table_name, cols in expected_tables.items():
            existing = {
                row[1]
                for row in conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            }
            if not existing:
                continue
            for col, col_type in cols.items():
                if col not in existing:
                    conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col} {col_type}"))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Create all tables in the database and migrate missing columns safely
    Base.metadata.create_all(bind=engine)
    _ensure_sqlite_columns()
    _backfill_study_completions()
    _run_fsrs_migrations()
    _run_tag_migration()
    from .core.config import settings
    from .core.runtime_registry import register_backend_runtime

    register_backend_runtime(settings.HOST, settings.PORT)
    yield


app = FastAPI(title="Mentorion API", lifespan=lifespan)
register_error_handlers(app)

# ------------
# Rate Limiter
# ------------
app.middleware("http")(rate_limit)

# Unchanged data is not sent again. Added before gzip, so it compares the plain body.
app.add_middleware(JsonEtagMiddleware)

# The list of notes is over 1 MB; a phone on a mobile network feels that.
app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=5)

app.include_router(v1_router, prefix="/api/v1")
app.include_router(v1_router, prefix="/api")

@app.get("/health")
def health():
    return {"status": "ok", "service": "mentorion"}

@app.get("/")
def root():
    return {"Hello": "World"}

if __name__ == "__main__":
    import uvicorn
    from .core.config import settings

    uvicorn.run("backend.app.main:app", host=settings.HOST, port=settings.PORT, reload=True)
