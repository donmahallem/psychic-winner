"""Core test suite for scx Findings Tracker v2 (runs during `docker build`)."""

import json
import sqlite3

from app.importer import import_markdown_dir
from app.migrate import migrate_from_sqlite


def test_consecutive_finding_ids_tags_and_structured_sections(client):
    c, _, _ = client
    r1 = c.post(
        "/api/findings",
        json={
            "title": "Fix seam containment",
            "tags": ["bug", "quick-win"],
            "severity": "high",
            "problem": "Seam point misclassified",
            "cause": "Asymmetric boundary check",
            "plan": "Normalize unflagged [0, period]",
            "verification": "Unit tests in periodic_extent1d",
            "files": [{"file_path": "crates/scx-num/src/periodic_extent1d.rs", "start_line": 280, "end_line": 325}],
        },
    )
    assert r1.status_code == 201
    f1 = r1.json()
    assert f1["id"] == 1
    assert f1["tags"] == ["bug", "quick-win"]
    assert f1["crates"] == ["scx-num"]
    assert f1["problem"] == "Seam point misclassified"

    r2 = c.post("/api/findings", json={"title": "Unify de Casteljau", "tags": ["clone"]})
    assert r2.status_code == 201
    assert r2.json()["id"] == 2


def test_lead_ingest_dedup_promote_and_fold(client):
    c, _, tmp_path = client
    crap_dir = tmp_path / "reports" / "crap"
    crap_dir.mkdir(parents=True)
    (crap_dir / "crap-scx-num.json").write_text(
        json.dumps(
            {
                "entries": [
                    {
                        "file": "crates/scx-num/src/foo.rs",
                        "function": "hot_fn",
                        "line": 42,
                        "cyclomatic": 12.0,
                        "coverage": 10.0,
                        "crap": 95.0,
                        "crate": "scx-num",
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    # First ingest creates Lead L-1 without touching Finding IDs, stamping baseline_commit
    res1 = c.post(
        "/api/leads/ingest",
        json={"tools": ["crap"], "min_crap": 30.0, "baseline_commit": "deadbeef01"},
    ).json()
    assert res1["created_count"] == 1
    assert res1["created_ids"] == [1]

    # Re-ingest is deduplicated by fingerprint
    res2 = c.post("/api/leads/ingest", json={"tools": ["crap"], "min_crap": 30.0}).json()
    assert res2["created_count"] == 0
    assert res2["skipped_existing"] == 1

    # Findings table is still empty until promoted
    assert c.get("/api/findings").json() == []

    # Promote Lead L-1 -> Finding #1 (carries over baseline_commit)
    promoted = c.post("/api/leads/1/promote", json={"tags": ["bug"]}).json()
    assert promoted["id"] == 1
    assert promoted["baseline_commit"] == "deadbeef01"
    assert promoted["files"][0]["symbol"] == "hot_fn"

    # Create a second colliding Lead L-2 and verify collision + fold
    lead2 = c.post(
        "/api/leads",
        json={
            "title": "RCA complexity in hot_fn",
            "source": "rust-code-analysis",
            "files": [{"file_path": "crates/scx-num/src/foo.rs", "start_line": 40, "end_line": 60, "symbol": "hot_fn"}],
        },
    ).json()
    assert lead2["id"] == 2
    cols = c.get("/api/collisions").json()
    assert len(cols) == 1
    assert cols[0]["lead"]["id"] == 2
    assert cols[0]["finding"]["id"] == 1

    folded = c.post("/api/leads/2/fold/1").json()
    assert folded["id"] == 1
    assert c.get("/api/collisions").json() == []


def test_pr_bundles_cycle_guard_and_heat_ranking(client):
    c, _, _ = client
    f1 = c.post("/api/findings", json={"title": "Base blocker", "severity": "high", "tags": ["bug"]}).json()
    f2 = c.post("/api/findings", json={"title": "Dependent task", "severity": "low", "tags": ["clone"]}).json()
    f3 = c.post("/api/findings", json={"title": "Sub-finding", "severity": "medium", "tags": ["clone"]}).json()

    # f2 depends_on f1 -> f1 gets +4 unblocks bonus, f2 gets -25 blocked penalty
    assert c.post("/api/relations", json={"from_id": f2["id"], "to_id": f1["id"], "kind": "depends_on", "reason": "needs base"}).status_code == 201
    ranked = c.get("/api/ranked?unblocked=false").json()
    scores = {r["id"]: r["heat_score"] for r in ranked}
    assert scores[f1["id"]] > scores[f2["id"]]

    # Custom Heat ranking
    r = c.post(f"/api/findings/{f3['id']}/rank", json={"impact": 5, "confidence": 5, "effort": 1, "conflict_risk": 1, "maintainer_signal": 5, "reason": "top priority"}).json()
    assert r["heat_score"] == 100.0

    # PR Bundle + cycle rejection
    b = c.post(f"/api/findings/{f1['id']}/bundle", json={"child_ids": [f3["id"]]}).json()
    assert b["child_count"] == 1
    cyc = c.post(f"/api/findings/{f3['id']}/bundle", json={"child_ids": [f1["id"]]})
    assert cyc.status_code == 400
    tree = c.get("/api/bundles?bundled_only=true").json()
    assert len(tree) == 1 and tree[0]["children"][0]["id"] == f3["id"]


def test_markdown_import_and_legacy_sqlite_migration(client):
    _, TestSession, tmp_path = client
    md_dir = tmp_path / "md"
    md_dir.mkdir()
    (md_dir / "bugs-0005-sample.md").write_text(
        "# bugs-0005: Sample bug\n\n"
        "- **Severity:** High\n"
        "- **Status:** `open` (PR #2364)\n"
        "- **Crates Affected:** `scx-num`\n\n"
        "## Problem\nBad boundary at `crates/scx-num/src/a.rs:10-20`.\n\n"
        "## Remediation\nFix the `<` to `<=`.\n\n"
        "## Verification Plan\n`cargo test -p scx-num`\n",
        encoding="utf-8",
    )
    with TestSession() as db:
        res = import_markdown_dir(db, md_dir)
        assert res["created"] == 1
        # Idempotent re-import
        res2 = import_markdown_dir(db, md_dir)
        assert res2["created"] == 0 and res2["skipped"] == 1

    # Build a tiny legacy SQLite v1 DB and migrate it into a fresh DB
    legacy_db = tmp_path / "legacy.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.executescript(
        """
        CREATE TABLE findings (
            id TEXT PRIMARY KEY, topic TEXT, title TEXT, status TEXT, severity TEXT,
            advice TEXT, baseline_commit TEXT, source TEXT, upstream_crate TEXT,
            pr_number INT, pr_url TEXT, issue_number INT, source_md_file TEXT, body_md TEXT
        );
        CREATE TABLE finding_crates (id INT, finding_id TEXT, crate_name TEXT);
        CREATE TABLE finding_files (id INT, finding_id TEXT, crate_name TEXT, file_path TEXT, start_line INT, end_line INT, symbol TEXT, note TEXT);
        CREATE TABLE finding_relations (id INT, from_id TEXT, to_id TEXT, kind TEXT, reason TEXT);
        INSERT INTO findings VALUES ('dups-0010','dups','Shared helper','open','low','','abc','jscpd','scx-num',NULL,'',NULL,'dups-0010.md','## Problem\nDup code');
        INSERT INTO findings VALUES ('bugs-0099','bugs','Unconfirmed hit','potential','medium','','','crap','',NULL,'',NULL,'','CRAP 40');
        INSERT INTO finding_crates VALUES (1,'dups-0010','scx-num');
        INSERT INTO finding_files VALUES (1,'dups-0010','scx-num','crates/scx-num/src/x.rs',1,10,'foo','');
        """
    )
    conn.commit()
    conn.close()

    with TestSession() as db:
        mres = migrate_from_sqlite(db, legacy_db)
        assert mres["findings_migrated"] == 1
        assert mres["leads_migrated"] == 1


def test_slow_test_baselines_suppress_expected_and_flag_regression(client):
    c, _, _ = client
    obs = {
        "crate_name": "scx-blend",
        "test_name": "trace::tests::heavy_matrix",
        "seconds": 65.0,
        "profile": "llvm-cov",
        "baseline_commit": "abc1234567",
    }
    # First observation -> creates a Lead
    r1 = c.post("/api/test-baselines/observe", json=obs).json()
    assert r1["action"] == "lead"
    lead_id = r1["lead_id"]

    # Mark lead as expected_slow (ceiling 100s) -> dismisses lead & creates baseline
    b = c.post(
        f"/api/leads/{lead_id}/expect-slow",
        json={"max_seconds": 100.0, "reason": "44 stalling traces"},
    ).json()
    assert b["expected_max_seconds"] == 100.0
    assert c.get("/api/leads?status=new").json() == []

    # Subsequent run within ceiling (75s <= 100s) -> suppressed, no Lead created
    r2 = c.post("/api/test-baselines/observe", json={**obs, "seconds": 75.0}).json()
    assert r2["action"] == "suppressed_expected_slow"
    assert c.get("/api/leads?status=new").json() == []

    # Regression past ceiling (180s > 100s) -> flags a regression Lead
    r3 = c.post("/api/test-baselines/observe", json={**obs, "seconds": 180.0}).json()
    assert r3["action"] == "regression_lead"
    new_leads = c.get("/api/leads?status=new").json()
    assert len(new_leads) == 1 and "regression" in new_leads[0]["suggested_tags"]
