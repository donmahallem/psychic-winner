"""Database engine and session management (MariaDB primary in Compose, SQLite for tests/local)."""

import os
from pathlib import Path
import time

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

DEFAULT_DB_URL = "sqlite:////data/findings.db"


def make_engine(url: str | None = None) -> Engine:
    db_url = url or os.environ.get("DATABASE_URL", DEFAULT_DB_URL)
    if db_url.startswith("sqlite:///"):
        raw_path = db_url[len("sqlite:///") :]
        if raw_path and raw_path != ":memory:":
            Path(raw_path).parent.mkdir(parents=True, exist_ok=True)

    connect_args = {"check_same_thread": False} if db_url.startswith("sqlite") else {}
    eng = create_engine(
        db_url,
        connect_args=connect_args,
        pool_pre_ping=True,
        future=True,
    )
    if db_url.startswith("sqlite"):

        @event.listens_for(eng, "connect")
        def _set_sqlite_pragmas(dbapi_conn, _conn_record):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            cur.close()

    return eng


engine = make_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def wait_for_db(eng: Engine, retries: int = 30, delay: float = 1.0) -> None:
    """Wait for MariaDB (or any network DB) to accept connections at container startup."""
    last_err: Exception | None = None
    for _ in range(retries):
        try:
            with eng.connect():
                return
        except Exception as e:
            last_err = e
            time.sleep(delay)
    if last_err:
        raise last_err


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
