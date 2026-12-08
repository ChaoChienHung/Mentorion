import os

from ..core.config import settings
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

os.makedirs(settings.DATABASE, exist_ok=True)
DATABASE_URL = f"sqlite:///{settings.DATABASE}/app.db"

engine = create_engine(
  DATABASE_URL,
  connect_args={"check_same_thread": False},
  echo=True
  )


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record):
  cursor = dbapi_connection.cursor()
  cursor.execute("PRAGMA foreign_keys=ON")
  cursor.close()

SessionLocal = sessionmaker(
  autocommit=False,
  autoflush=False,
  bind=engine
  )
