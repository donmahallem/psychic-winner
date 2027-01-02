"""A tracker on an empty in-memory database, with its own reports, markdown and repository."""

from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import main as app_main, repo as app_repo
from app.db import get_db


@pytest.fixture()
def client(tmp_path: Path, monkeypatch):
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    event.listen(eng, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
    TestSession = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    def _override_db():
        db = TestSession()
        try:
            yield db
        finally:
            db.close()

    monkeypatch.setattr(app_main, "engine", eng)
    # Read the commit of the repository at every call: the tests change it between two requests
    monkeypatch.setattr(app_repo, "POLL_SECONDS", 0)
    monkeypatch.setattr(app_main, "REPORTS_DIR", tmp_path / "reports")
    monkeypatch.setattr(app_main, "FINDINGS_MD_DIR", tmp_path / "md")
    monkeypatch.setattr(app_main, "REPO_DIR", tmp_path / "repo")
    monkeypatch.setattr(app_main, "LEGACY_SQLITE_PATH", tmp_path / "none.db")
    app_main.app.dependency_overrides[get_db] = _override_db

    with TestClient(app_main.app) as c:
        yield c, TestSession, tmp_path

    app_main.app.dependency_overrides.clear()


@pytest.fixture()
def repo(tmp_path: Path):
    """Writes files and "commits" them, as far as the tracker looks at a repository."""

    def commit(sha: str, files: dict[str, str]):
        root = tmp_path / "repo"
        (root / ".git").mkdir(parents=True, exist_ok=True)
        (root / ".git" / "HEAD").write_text(sha, encoding="utf-8")
        for name, body in files.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_bytes(body.encode("utf-8"))

    return commit
