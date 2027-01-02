"""An existing database keeps everything it holds when the schema changes."""

from datetime import datetime
import json
from pathlib import Path
import sqlite3

import pytest
import sqlalchemy
from sqlalchemy import event, inspect, text
from sqlalchemy.orm import Session

from app import schema
from app.backup import dump, restore, write_backup
from app.db import Base
from app.models import CodeEdge, CodeIndex, CodeMetrics, CodeSimilar, Finding, Lead
from app.schema import LATEST, SchemaTooNew, current_version, upgrade

NOTES = """# bugs-0011: Pick reaches too far

- **ID:** `bugs-0011`
- **Severity:** Low
- **Status:** `in review`, [PR #2348](https://github.com/tangency-labs/scx/pull/2348). [PR #2362](https://github.com/tangency-labs/scx/pull/2362) on top fixes the rest.
- **Upstream GitHub Status:** follow-up to PR #808

## Problem

Too far.

## Exact Locations

`crates/scx-bodyq/src/pick.rs:10`

## Remediation

Stop earlier.

## Verification Plan

Count the picks.

## Intended or by accident

By accident.
"""


def create_engine(url: str):
    """A database in a file that does not wait for the disk, which takes a second per migration."""
    eng = sqlalchemy.create_engine(url)
    def enable_sqlite(conn, _):
        conn.execute("PRAGMA synchronous=OFF")
        conn.execute("PRAGMA foreign_keys=ON")

    event.listen(eng, "connect", enable_sqlite)
    return eng


def old_database(path: Path, *, edited: bool = False):
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA synchronous=OFF")
    conn.executescript((Path(__file__).parent / "schema_v0.sql").read_text(encoding="utf-8"))
    t = "2026-12-28 10:00:00"

    def add(table: str, **row):
        cols = ", ".join(row)
        conn.execute(f"INSERT INTO {table} ({cols}) VALUES ({', '.join('?' * len(row))})", list(row.values()))

    def finding(id: int, legacy: str | None, status: str, pr: int | None, issue: int | None, notes: str, **more):
        texts = {k: "" for k in ("problem", "cause", "plan", "verification", "scope_notes", "advice", "baseline_commit",
                                 "last_verified_commit", "upstream_crate", "pr_url", "pr_state", "pr_ci", "pr_note",
                                 "source_md_file")}
        add("findings", id=id, legacy_id=legacy, title=f"Finding {id}", status=status, severity="low",
            source="manual", pr_number=pr, issue_number=issue, notes_md=notes, created_at=t, updated_at=t,
            **{**texts, **more})

    # As the old import left it: the verification plan stands under `plan`.
    finding(1, "bugs-0011", "in_review", 2348, None, NOTES, problem="Too far.",
            plan="Stop earlier.\n\nCount the picks.")
    finding(2, "bugs-0007", "open", 2149, None, "# x\n\n- **Status:** `open`, waits for #2149\n")
    finding(3, "dups-0018", "open", 887, None, "# x\n\n- **Status:** `open`, can start\n")
    finding(4, "dups-0020", "in_review", 958, 926, "# Copies missed by #926\n\n- **Status:** `open`, in review\n")
    finding(5, "bugs-0012", "in_review", 2354, 2343,
            "# x\n\n- **Status:** in review, [PR #2354](https://github.com/tangency-labs/scx/pull/2354), for "
            "[issue #2343](https://github.com/tangency-labs/scx/issues/2343)\n")
    finding(6, None, "open", None, None, "", parent_id=1)
    for i in range(1, 6):
        add("finding_events", finding_id=i, event_type="migrated", summary="Migrated", created_at=t)
    if edited:
        add("finding_events", finding_id=1, event_type="updated", summary="status", created_at=t)
    add("finding_files", finding_id=1, crate_name="scx-bodyq", file_path="crates/scx-bodyq/src/pick.rs",
        start_line=10, end_line=10, symbol="", note="")
    add("finding_relations", from_id=1, to_id=2, kind="related", reason="r", created_at=t)
    add("leads", id=1, source="jscpd-semantic", status="new", title="Copy", summary="", suggested_tags="clone",
        severity="low", baseline_commit="", metrics_json="", created_at=t, updated_at=t)
    add("lead_files", lead_id=1, crate_name="", file_path="scx-algo/src/grid.rs", start_line=1, end_line=9, symbol="")
    conn.commit()
    conn.close()
    return create_engine(f"sqlite:///{path}")


def test_old_database_is_backed_up_and_brought_up_to_date(tmp_path):
    eng = old_database(tmp_path / "old.db")
    before = dump(eng)["tables"]
    assert upgrade(eng, tmp_path / "backups") == [m.version for m in schema.MIGRATIONS]
    assert current_version(eng) == LATEST

    [backup] = (tmp_path / "backups").glob("*.json")
    assert json.loads(backup.read_text(encoding="utf-8"))["tables"] == before

    # Nothing of the old content is lost or changed, but for what a migration is there to change.
    after = dump(eng)["tables"]
    meant = {
        "findings": {"plan", "verification", "issue_number"},
        "lead_files": {"file_path", "crate_name"},
    }
    for table, rows in before.items():
        assert len(after[table]) == len(rows)
        for old, new in zip(rows, after[table], strict=True):
            assert {k: v for k, v in old.items() if k not in meant.get(table, ())} == {
                k: new[k] for k in old if k not in meant.get(table, ())
            }

    with Session(eng) as db:
        roles = {f.id: {ln.pr_number: ln.role for ln in f.pr_links} for f in db.query(Finding)}
        assert roles == {
            1: {2348: "fixes", 2362: "fixes"},  # not 808, which only the head names
            2: {2149: "waits_for"},
            3: {887: "related"},  # landing of a PR it once waited for is not its fix
            4: {958: "fixes", 926: "related"},
            5: {2354: "fixes"},
            6: {},
        }
        assert {f.id: f.issue_number for f in db.query(Finding)}[4] is None
        assert db.get(Finding, 5).issue_number == 2343
        f = db.get(Finding, 1)
        assert (f.plan, f.verification) == ("Stop earlier.", "Count the picks.")
        for kept in ("## Exact Locations", "By accident.", "follow-up to PR #808"):
            assert kept in f.extra_md
        assert "Too far." not in f.extra_md
        assert f.md_revision == f.revision == 1
        [loc] = db.get(Lead, 1).files
        assert (loc.file_path, loc.crate_name) == ("crates/scx-algo/src/grid.rs", "scx-algo")


def test_migrating_twice_changes_nothing(tmp_path):
    eng = old_database(tmp_path / "old.db")
    upgrade(eng, tmp_path / "b")
    once = dump(eng)
    assert upgrade(eng, tmp_path / "b") == []
    assert dump(eng)["tables"] == once["tables"]
    assert len(list((tmp_path / "b").iterdir())) == 1


@pytest.mark.parametrize("stop_in", range(len(schema.MIGRATIONS)))
def test_a_migration_that_stops_half_way_can_run_again(tmp_path, monkeypatch, stop_in):
    whole = old_database(tmp_path / "whole.db")
    upgrade(whole, tmp_path / "b")

    eng = old_database(tmp_path / "broken.db")
    good = schema.MIGRATIONS[stop_in]

    def run_then_fail(conn):
        good.run(conn)
        conn.commit()  # MariaDB keeps what a failed schema change did
        raise RuntimeError("power cut")

    broken = list(schema.MIGRATIONS)
    broken[stop_in] = schema.Migration(good.version, good.name, run_then_fail)
    monkeypatch.setattr(schema, "MIGRATIONS", broken)
    with pytest.raises(RuntimeError):
        upgrade(eng, tmp_path / "b")
    assert current_version(eng) == stop_in
    monkeypatch.undo()
    upgrade(eng, tmp_path / "b")

    def content(e):
        tables = dump(e)["tables"]
        for row in tables["finding_prs"] + tables["schema_migrations"]:
            row.pop("created_at", None), row.pop("applied_at", None)
        return tables

    assert content(eng) == content(whole)


def test_an_edited_finding_keeps_its_text(tmp_path):
    eng = old_database(tmp_path / "old.db", edited=True)
    upgrade(eng, tmp_path / "b")
    with Session(eng) as db:
        f = db.get(Finding, 1)
        assert f.plan == "Stop earlier.\n\nCount the picks."
        assert f.md_revision != f.revision


def test_no_backup_means_no_migration(tmp_path, monkeypatch):
    monkeypatch.delenv("BACKUP_DIR", raising=False)
    eng = old_database(tmp_path / "old.db")
    before = dump(eng)["tables"]
    with pytest.raises(RuntimeError, match="BACKUP_DIR"):
        upgrade(eng)
    assert dump(eng)["tables"] == before


def test_a_newer_database_is_refused(tmp_path):
    eng = old_database(tmp_path / "old.db")
    upgrade(eng, tmp_path / "b")
    with eng.begin() as conn:
        conn.execute(text("INSERT INTO schema_migrations VALUES (999, 'later', '2027-01-01')"))
    with pytest.raises(SchemaTooNew):
        upgrade(eng, tmp_path / "b")


def test_migrated_and_new_databases_have_the_same_columns(tmp_path):
    old, new = old_database(tmp_path / "old.db"), create_engine(f"sqlite:///{tmp_path / 'new.db'}")
    upgrade(old, tmp_path / "b")
    assert upgrade(new) == [] and current_version(new) == LATEST

    def columns(e):
        insp = inspect(e)
        return {t: {c["name"] for c in insp.get_columns(t)} for t in insp.get_table_names()}

    assert columns(old) == columns(new)


@pytest.mark.parametrize("migrated_before", [False, True])
def test_a_backup_restores_into_an_empty_database(tmp_path, migrated_before):
    eng = old_database(tmp_path / "old.db")
    if migrated_before:
        upgrade(eng, tmp_path / "b")
    data = json.loads(write_backup(eng, tmp_path / "out").read_text(encoding="utf-8"))
    if not migrated_before:
        upgrade(eng, tmp_path / "b")

    back = create_engine(f"sqlite:///{tmp_path / 'back.db'}")
    restore(back, data)
    a, b = dump(eng)["tables"], dump(back)["tables"]
    for t in (a, b):
        t.pop("schema_migrations")
        for row in t["finding_prs"]:
            row.pop("created_at")
        for rows in t.values():
            for row in rows:  # the two ways of writing the same time
                row.update({k: v[:19].replace("T", " ") for k, v in row.items() if k.endswith("_at") and v})
    assert a == b
    assert current_version(back) == LATEST

    with pytest.raises(ValueError, match="not empty"):
        restore(back, data)


CODE_TABLES = {"code_index", "code_files", "code_symbols", "code_edges", "code_similar", "code_metrics"}


def add_code_rows(eng) -> None:
    with eng.begin() as conn:
        conn.execute(CodeIndex.__table__.insert().values(state="ready", started_at=datetime(2026, 12, 31)))
        edge = {"index_id": 1, "src": 0, "dst": 1, "kind": "calls", "times": 1, "first_line": 3}
        conn.execute(CodeEdge.__table__.insert().values(edge))
        pair = {"index_id": 1, "a": 0, "b": 1, "kind": "token", "score": 0.93, "line_count": 9, "same": 0.5}
        conn.execute(CodeSimilar.__table__.insert().values(pair))
        scores = {"index_id": 1, "n": 0, "cognitive": 31, "cyclomatic": 9, "ploc": 40, "mi": -12.5}
        conn.execute(CodeMetrics.__table__.insert().values(scores))
        columns = "commit_date, similar_json, similar_note, metrics_json, metrics_note"
        assert tuple(conn.execute(text(f"SELECT {columns} FROM code_index")).one()) == ("",) * 5


def test_schema_6_gets_the_tables_of_the_code_index(tmp_path, monkeypatch):
    eng = old_database(tmp_path / "old.db")
    monkeypatch.setattr(schema, "MIGRATIONS", schema.MIGRATIONS[:6])
    monkeypatch.setattr(schema, "LATEST", 6)
    upgrade(eng, tmp_path / "b")
    Base.metadata.drop_all(eng, tables=[Base.metadata.tables[t] for t in CODE_TABLES])
    monkeypatch.undo()
    assert current_version(eng) == 6 and not CODE_TABLES & set(inspect(eng).get_table_names())
    before = dump(eng)["tables"]

    assert upgrade(eng, tmp_path / "b7") == [7, 8, 9]
    assert CODE_TABLES <= set(inspect(eng).get_table_names())
    after = dump(eng)["tables"]
    assert [r["version"] for r in after.pop("schema_migrations")] == [1, 2, 3, 4, 5, 6, 7, 8, 9]
    before.pop("schema_migrations")
    assert after == before
    # The tables work: what the models say is what the database has
    add_code_rows(eng)


def test_schema_7_keeps_its_indexes_and_can_take_scores(tmp_path, monkeypatch):
    eng = old_database(tmp_path / "old.db")
    monkeypatch.setattr(schema, "MIGRATIONS", schema.MIGRATIONS[:7])
    monkeypatch.setattr(schema, "LATEST", 7)
    upgrade(eng, tmp_path / "b")
    # As version 7 made them: without the table of the scores and the two columns
    Base.metadata.drop_all(eng, tables=[Base.metadata.tables["code_metrics"]])
    with eng.begin() as conn:
        for column in ("metrics_json", "metrics_note"):
            conn.execute(text(f"ALTER TABLE code_index DROP COLUMN {column}"))
        conn.execute(
            text(
                "INSERT INTO code_index (state, commit_sha, commit_date, commit_subject, built_at, tool, folder,"
                " started_at, files, symbols, external_symbols, edges, rows_read, error, meta_json, cleared,"
                " similar_json, similar_note) VALUES ('ready', 'abc', '', '', '', '', '', '2026-12-31', 1, 1, 0, 0, 2,"
                " '', '', 0, '', '')"
            )
        )
    monkeypatch.undo()
    assert upgrade(eng, tmp_path / "b8") == [8, 9]
    with eng.connect() as conn:
        assert conn.execute(text("SELECT commit_sha FROM code_index")).scalar() == "abc"
        assert conn.execute(text("SELECT COUNT(*) FROM code_metrics")).scalar() == 0


def test_schema_9_rebuilds_code_tables_with_cascade_delete(tmp_path, monkeypatch):
    eng = old_database(tmp_path / "old.db")
    monkeypatch.setattr(schema, "MIGRATIONS", schema.MIGRATIONS[:8])
    monkeypatch.setattr(schema, "LATEST", 8)
    upgrade(eng, tmp_path / "b")
    monkeypatch.undo()

    assert upgrade(eng, tmp_path / "b9") == [9]
    add_code_rows(eng)
    with eng.begin() as conn:
        conn.execute(sqlalchemy.delete(CodeIndex.__table__).where(CodeIndex.__table__.c.id == 1))
        for table in (CodeEdge, CodeSimilar, CodeMetrics):
            assert conn.scalar(sqlalchemy.select(sqlalchemy.func.count()).select_from(table.__table__)) == 0


def test_the_code_index_stays_out_of_a_backup(tmp_path, monkeypatch):
    eng = old_database(tmp_path / "old.db")
    upgrade(eng, tmp_path / "b")
    add_code_rows(eng)
    data = json.loads(write_backup(eng, tmp_path / "out").read_text(encoding="utf-8"))
    assert not [t for t in data["tables"] if t.startswith("code_")]
    assert data["left_out"]["tables"] == "code_*" and "index-code" in data["left_out"]["why"]
    assert len(data["tables"]["findings"]) == 6

    # Also out of the one that is written before a migration
    later = schema.Migration(LATEST + 1, "later", lambda conn: None)
    monkeypatch.setattr(schema, "MIGRATIONS", [*schema.MIGRATIONS, later])
    monkeypatch.setattr(schema, "LATEST", LATEST + 1)
    assert upgrade(eng, tmp_path / "later") == [LATEST + 1]
    [backup] = (tmp_path / "later").glob("*.json")
    assert not [t for t in json.loads(backup.read_text(encoding="utf-8"))["tables"] if t.startswith("code_")]


def test_a_backup_restores_beside_a_code_index(tmp_path):
    eng = old_database(tmp_path / "old.db")
    data = dump(eng)
    back = create_engine(f"sqlite:///{tmp_path / 'back.db'}")
    upgrade(back)
    add_code_rows(back)
    with back.connect() as conn:
        assert conn.execute(text("SELECT kind FROM code_edges")).scalars().all() == ["calls"]
    counts = restore(back, data)
    assert counts["findings"] == 6 and not CODE_TABLES & set(counts)
    with back.connect() as conn:
        assert conn.execute(text("SELECT kind FROM code_edges")).scalars().all() == ["calls"]
        assert conn.execute(text("SELECT score FROM code_similar")).scalars().all() == [0.93]
