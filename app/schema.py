"""Versioned schema migrations for existing databases (MariaDB and SQLite).

How to change the schema:
1. Change `models.py`.
2. Append one `Migration` to `MIGRATIONS` with the next number. Never edit or reorder one that has
   run somewhere: a database only runs the numbers it has not seen.
3. Make every step repeatable (`add_column` and `create_all` are). MariaDB commits each DDL
   statement at once, so a migration that stops half-way is simply run again from its start.
4. Only add. Dropping or renaming a column makes it impossible to go back to the older image.
5. Add a test to `tests/test_migrations.py` that starts from the older schema.

A new database is created from `models.py` directly and marked as up to date. Before an existing
one is changed, a full JSON backup is written to `BACKUP_DIR`; without it nothing is migrated.
The `code_*` tables are not in it: their content is derived (see `backup.py`).
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
import hashlib
import os
from pathlib import Path
import re

from sqlalchemy import inspect, text
from sqlalchemy.engine import Connection, Engine

from .backup import write_backup
from .db import Base

VERSION_TABLE = "schema_migrations"


class SchemaTooNew(RuntimeError):
    """The database was changed by a newer version of the tracker."""


@dataclass(frozen=True)
class Migration:
    version: int
    name: str
    run: Callable[[Connection], None]


def add_column(conn: Connection, table: str, column: str, ddl: str) -> None:
    insp = inspect(conn)
    if not insp.has_table(table) or column in {c["name"] for c in insp.get_columns(table)}:
        return
    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))


def _utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


# ─────────────────────────── the migrations ───────────────────────────


def _m1_commit_columns(conn: Connection) -> None:
    """The two columns that `ensure_schema_columns` added before there were versions."""
    add_column(conn, "findings", "last_verified_commit", "VARCHAR(64) DEFAULT ''")
    add_column(conn, "leads", "baseline_commit", "VARCHAR(64) DEFAULT ''")


def _m2_new_columns(conn: Connection) -> None:
    txt, s64 = "TEXT NOT NULL DEFAULT ''", "VARCHAR(64) NOT NULL DEFAULT ''"
    add_column(conn, "findings", "status_reason", txt)
    add_column(conn, "findings", "remaining", txt)
    add_column(conn, "findings", "landed_commit", s64)
    add_column(conn, "findings", "extra_md", txt)
    add_column(conn, "findings", "claimed_by", s64)
    add_column(conn, "findings", "claimed_at", "DATETIME NULL")
    add_column(conn, "findings", "revision", "INTEGER NOT NULL DEFAULT 1")
    add_column(conn, "findings", "md_hash", s64)
    add_column(conn, "findings", "md_revision", "INTEGER NOT NULL DEFAULT 0")
    add_column(conn, "finding_files", "verified_hash", s64)
    add_column(conn, "finding_events", "author", s64)
    add_column(conn, "finding_events", "detail", txt)
    add_column(conn, "leads", "status_reason", txt)


PR_IN_TEXT = re.compile(r"/pull/(\d+)|\bPR\s*#(\d+)")
WAITS_FOR = re.compile(r"waits? for (?:\[?PR )?\[?#(\d+)", re.IGNORECASE)
ISSUE_IN_TEXT = re.compile(r"/issues/(\d+)|\bissue\s*\[?#(\d+)", re.IGNORECASE)
STATUS_LINE = re.compile(r"^-\s+\*\*Status:?\*\*:?\s*(.+)$", re.MULTILINE)


def links_from_text(status: str, pr_number: int | None, notes_md: str) -> dict[int, str]:
    """Which PRs a finding names, and what they are to it.

    A PR counts as the fix only if the finding says that work was done there. For an open finding
    it is merely related, so that nobody takes its landing for the end of the finding.
    """
    m = STATUS_LINE.search(notes_md or "")
    line = m.group(1) if m else ""
    waits = {int(n) for n in WAITS_FOR.findall(line)}
    worked_on = status in ("in_review", "partial", "done")
    links: dict[int, str] = {}
    for a, b in PR_IN_TEXT.findall(line):
        links[int(a or b)] = "fixes" if worked_on else "related"
    if pr_number:
        links.setdefault(pr_number, "fixes" if worked_on else "related")
    for n in waits:
        links[n] = "waits_for"
    return links


def _m3_pull_request_links(conn: Connection) -> None:
    rows = conn.execute(text("SELECT id, status, pr_number, issue_number, notes_md FROM findings")).all()
    have = {(r[0], r[1]) for r in conn.execute(text("SELECT finding_id, pr_number FROM finding_prs"))}
    known = set(conn.execute(text("SELECT number FROM pull_requests")).scalars())
    for fid, status, pr, issue, notes in rows:
        links = links_from_text(status, pr, notes or "")
        # The old import took any `#123` for an issue, also where the text means a PR.
        if issue and notes and str(issue) not in {a or b for a, b in ISSUE_IN_TEXT.findall(notes)}:
            conn.execute(text("UPDATE findings SET issue_number = NULL WHERE id = :i"), {"i": fid})
            links.setdefault(issue, "related")
        for number, role in links.items():
            if number not in known:
                conn.execute(
                    text(
                        "INSERT INTO pull_requests (number, title, author, state, ci, unresolved,"
                        " maintainer_note, landed_commit, changed_files)"
                        " VALUES (:n, '', '', '', '', 0, '', '', 0)"
                    ),
                    {"n": number},
                )
                known.add(number)
            if (fid, number) not in have:
                conn.execute(
                    text(
                        "INSERT INTO finding_prs (finding_id, pr_number, role, note, created_at)"
                        " VALUES (:f, :n, :r, '', :t)"
                    ),
                    {"f": fid, "n": number, "r": role, "t": _utcnow()},
                )
                have.add((fid, number))


def _m4_whole_write_up(conn: Connection) -> None:
    """Fill `extra_md` with the parts of the markdown that no field held, and note which findings
    still exactly as imported, so that a later import does not overwrite edited ones. Those get
    their sections read again: the old import put a "Verification Plan" under `plan`."""
    from .importer import extra_sections, extract_sections

    edited = set(
        conn.execute(
            text("SELECT DISTINCT finding_id FROM finding_events WHERE event_type NOT IN ('imported', 'migrated')")
        ).scalars()
    )
    for fid, notes, extra in conn.execute(text("SELECT id, notes_md, extra_md FROM findings")).all():
        if not (notes or "").strip():
            continue
        conn.execute(
            text("UPDATE findings SET extra_md = :e, md_hash = :h, md_revision = :r WHERE id = :i"),
            {
                "e": extra or extra_sections(notes),
                "h": md_digest(notes),
                "r": 0 if fid in edited else 1,
                "i": fid,
            },
        )
        if fid not in edited:
            conn.execute(
                text("UPDATE findings SET plan = :plan, verification = :verification WHERE id = :i"),
                {k: v for k, v in extract_sections(notes).items() if k in ("plan", "verification")} | {"i": fid},
            )


def _m5_repo_paths(conn: Connection) -> None:
    """Scan reports name files from `crates/`; findings name them from the repository root."""
    for table in ("lead_files", "finding_files"):
        for rid, path in conn.execute(
            text(f"SELECT id, file_path FROM {table} WHERE file_path LIKE 'scx-%'")
        ).all():
            conn.execute(
                text(f"UPDATE {table} SET file_path = :p, crate_name = :c WHERE id = :i"),
                {"p": f"crates/{path}"[:255], "c": path.split("/")[0][:64], "i": rid},
            )


def _m6_bench_runs(conn: Connection) -> None:
    """`bench_runs` table is created by `Base.metadata.create_all` before migrations run."""
    _ = conn


def _m7_code_index(conn: Connection) -> None:
    """The `code_*` tables are created by `Base.metadata.create_all` before migrations run. They
    stay empty until `cli.py index-code` loads an index, and `code_similar` until there are pairs."""
    _ = conn


def _m8_code_metrics(conn: Connection) -> None:
    """The scores of functions: `code_metrics` is created by `Base.metadata.create_all` before, and
    the two columns say what an index has of them."""
    add_column(conn, "code_index", "metrics_json", "TEXT NOT NULL DEFAULT ''")
    add_column(conn, "code_index", "metrics_note", "TEXT NOT NULL DEFAULT ''")


def _m9_code_index_cascade(conn: Connection) -> None:
    """Rebuild derived code-index tables so they all cascade when an index commit is deleted.
    The rows are replaceable from `cli.py index-code`, and are not included in backups."""
    from .models import CodeEdge, CodeFile, CodeIndex, CodeMetrics, CodeSimilar, CodeSymbol

    child_tables = (CodeFile, CodeSymbol, CodeEdge, CodeSimilar, CodeMetrics)
    if all(
        any(
            fk.get("referred_table") == "code_index"
            and str((fk.get("options") or {}).get("ondelete", "")).upper() == "CASCADE"
            for fk in inspect(conn).get_foreign_keys(model.__table__.name)
        )
        for model in child_tables
    ):
        return

    for table in (
        CodeMetrics.__table__,
        CodeSimilar.__table__,
        CodeEdge.__table__,
        CodeSymbol.__table__,
        CodeFile.__table__,
        CodeIndex.__table__,
    ):
        table.drop(conn, checkfirst=True)

    for table in (
        CodeIndex.__table__,
        CodeFile.__table__,
        CodeSymbol.__table__,
        CodeEdge.__table__,
        CodeSimilar.__table__,
        CodeMetrics.__table__,
    ):
        table.create(conn, checkfirst=True)


MIGRATIONS = [
    Migration(1, "commit columns", _m1_commit_columns),
    Migration(2, "claims, reasons, revisions and file hashes", _m2_new_columns),
    Migration(3, "pull requests with a role for each finding", _m3_pull_request_links),
    Migration(4, "whole write-up and import state", _m4_whole_write_up),
    Migration(5, "paths from the repository root", _m5_repo_paths),
    Migration(6, "bench runs table", _m6_bench_runs),
    Migration(7, "code index tables", _m7_code_index),
    Migration(8, "scores of functions in the code index", _m8_code_metrics),
    Migration(9, "cascade delete code index rows", _m9_code_index_cascade),
]
LATEST = MIGRATIONS[-1].version


def md_digest(md: str) -> str:
    return hashlib.sha256(md.replace("\r\n", "\n").strip().encode("utf-8")).hexdigest()


# ─────────────────────────── running them ───────────────────────────


def current_version(eng: Engine) -> int:
    with eng.connect() as conn:
        if not inspect(conn).has_table(VERSION_TABLE):
            return 0
        return conn.execute(text(f"SELECT MAX(version) FROM {VERSION_TABLE}")).scalar() or 0


def _mark(conn: Connection, m: Migration) -> None:
    conn.execute(
        text(f"INSERT INTO {VERSION_TABLE} (version, name, applied_at) VALUES (:v, :n, :t)"),
        {"v": m.version, "n": m.name, "t": _utcnow()},
    )


def upgrade(eng: Engine, backup_dir: Path | None = None) -> list[int]:
    """Bring the database to the schema of this version. Returns the migrations that ran."""
    fresh = not inspect(eng).has_table("findings")
    version = current_version(eng)
    if version > LATEST:
        raise SchemaTooNew(
            f"The database has schema version {version}, this tracker knows {LATEST}. "
            "Use the newer image, or restore a backup from before the change."
        )
    pending = [m for m in MIGRATIONS if m.version > version]
    if not pending:
        return []

    if not fresh:
        target = backup_dir or (Path(os.environ["BACKUP_DIR"]) if os.environ.get("BACKUP_DIR") else None)
        if target is None:
            raise RuntimeError("BACKUP_DIR is not set, so an existing database is not migrated")
        path = write_backup(eng, target, f"before-v{LATEST}")
        print(f"[schema] backup written to {path}", flush=True)

    with eng.begin() as conn:
        conn.execute(
            text(
                f"CREATE TABLE IF NOT EXISTS {VERSION_TABLE}"
                " (version INTEGER PRIMARY KEY, name VARCHAR(128) NOT NULL, applied_at DATETIME NOT NULL)"
            )
        )
    Base.metadata.create_all(bind=eng)
    for m in pending:
        with eng.begin() as conn:
            if not fresh:
                m.run(conn)
            _mark(conn, m)
        print(f"[schema] {m.version}: {m.name}", flush=True)
    return [] if fresh else [m.version for m in pending]
