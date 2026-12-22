"""The first page load of a new database sends several requests at once."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.api.v1 import dependencies
from backend.app.db.base import Base
from backend.app.db.models import User as DBUser


def test_concurrent_first_requests_share_one_default_user(tmp_path, monkeypatch):
    engine = create_engine(
        f"sqlite:///{tmp_path}/app.db", connect_args={"check_same_thread": False}
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine)

    # Hold every request between "no user yet" and "create it" so they always collide.
    barrier = Barrier(4, timeout=10)

    def hash_together(_password):
        barrier.wait()
        return "hash"

    monkeypatch.setattr(dependencies, "get_password_hash", hash_together)

    def first_request(_):
        db = SessionLocal()
        try:
            return dependencies.get_current_user_optional(db=db, token=None).id
        finally:
            db.close()

    with ThreadPoolExecutor(4) as pool:
        assert list(pool.map(first_request, range(4))) == [1, 1, 1, 1]

    db = SessionLocal()
    try:
        assert db.query(DBUser).count() == 1
    finally:
        db.close()
        engine.dispose()
