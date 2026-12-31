"""PR roles, landing, claims, notes, clashes, freshness and the imports."""

from datetime import timedelta
import json
import subprocess

import pytest

from app import workflow
from app.freshness import blob_id
from app.models import Finding


def new(c, title="A finding", **more) -> dict:
    r = c.post("/api/findings", json={"title": title, **more})
    assert r.status_code == 201, r.text
    return r.json()


def link(c, fid, number, role="fixes"):
    r = c.post(f"/api/findings/{fid}/prs", json={"pr_number": number, "role": role})
    assert r.status_code == 200, r.text
    return r.json()


def sync(c, *pulls):
    r = c.post("/api/pulls/sync", json=[{"state": "OPEN", **p} for p in pulls])
    assert r.status_code == 200, r.text
    return r.json()


def ranked(c, **q):
    return [f["id"] for f in c.get("/api/ranked", params=q).json()]


def attention(c, **q):
    return [(a["finding_id"], a["pr_number"], a["what"]) for a in c.get("/api/attention", params=q).json()]


# ─────────────────────────── PRs ───────────────────────────


def test_a_finding_has_several_prs_with_a_role_each(client):
    c, _, _ = client
    f = new(c, prs={1008: "waits_for"}, pr_number=2348)
    link(c, f["id"], 2362)
    got = link(c, f["id"], 855, "related")
    assert {p["number"]: p["role"] for p in got["prs"]} == {
        1008: "waits_for", 2348: "fixes", 2362: "fixes", 855: "related",
    }
    assert got["pr_number"] == 2362  # the newest fix
    sync(c, {"number": 2362, "state": "CLOSED"}, {"number": 2348})
    assert c.get(f"/api/findings/{f['id']}").json()["pr_number"] == 2348  # the one still open
    got = c.delete(f"/api/findings/{f['id']}/prs/2348").json()
    assert 2348 not in {p["number"] for p in got["prs"]}
    assert c.delete(f"/api/findings/{f['id']}/prs/2348").status_code == 404
    assert c.post(f"/api/findings/{f['id']}/prs", json={"pr_number": 1, "role": "maybe"}).status_code == 422


@pytest.mark.parametrize(
    ("pull", "waits"),
    [
        (None, True),
        ({"state": "OPEN"}, True),
        ({"state": "DRAFT"}, True),
        ({"state": "CLOSED"}, True),  # closed without a commit on main is not landed
        ({"state": "CLOSED", "landed_commit": "cafe8b1dce"}, False),
        ({"state": "MERGED"}, False),
    ],
)
def test_next_leaves_out_what_waits_for_a_pr(client, pull, waits):
    c, _, _ = client
    f = new(c, severity="high")
    free = new(c)
    link(c, f["id"], 1008, "waits_for")
    if pull:
        sync(c, {"number": 1008, **pull})
    assert ranked(c) == ([free["id"]] if waits else [f["id"], free["id"]])
    got = c.get(f"/api/findings/{f['id']}").json()
    assert got["heat"]["blocked"] is waits
    assert got["waits_for_prs"] == ([1008] if waits else [])


def test_a_sync_never_closes_a_finding(client):
    c, _, _ = client
    ids = {}
    for role in ("fixes", "waits_for", "related"):
        ids[role] = new(c)["id"]
        link(c, ids[role], 887, role)
    sync(c, {"number": 887, "state": "CLOSED", "landed_commit": "82c8a29a02"})
    assert {c.get(f"/api/findings/{i}").json()["status"] for i in ids.values()} == {"open"}
    assert attention(c) == [
        (ids["fixes"], 887, "its fix is on main: check that it covers everything, then `land` it"),
        (ids["waits_for"], 887, "the PR it waited for has landed, so it can start"),
    ]


def test_a_commit_found_on_main_is_not_forgotten(client):
    c, _, _ = client
    f = new(c)
    link(c, f["id"], 7)
    sync(c, {"number": 7, "state": "CLOSED", "landed_commit": "82c8a29a02"})
    sync(c, {"number": 7, "state": "CLOSED"})
    assert c.get(f"/api/findings/{f['id']}").json()["prs"][0]["landed"] is True


def test_attention_shows_news_once(client):
    c, _, _ = client
    f = new(c, status="in_review", pr_number=5)
    pr = {"number": 5, "ci": "fail", "unresolved": 2, "maintainer_note": "Nice", "maintainer_at": "2026-12-28T10:00:00Z"}
    sync(c, pr)
    assert attention(c) == [
        (f["id"], 5, "CI failed"),
        (f["id"], 5, "2 open review thread(s)"),
        (f["id"], 5, "a maintainer wrote"),
    ]
    assert c.post("/api/pulls/5/seen").status_code == 200
    assert attention(c) == []
    assert len(attention(c, include_seen=True)) == 2
    # The same again, and CI that starts over, is no news. Another thread is.
    assert sync(c, pr)["news"] == [] and attention(c) == []
    assert sync(c, {**pr, "ci": "pending"})["news"] == [] and attention(c) == []
    assert sync(c, {**pr, "ci": "pass", "unresolved": 3})["news"] == [
        {"number": 5, "changed": ["ci", "unresolved"]}
    ]
    assert (f["id"], 5, "3 open review thread(s)") in attention(c)
    assert c.post("/api/pulls/6/seen").status_code == 404


def test_attention_names_a_review_without_a_pr(client):
    c, _, _ = client
    f = new(c, status="in_review")
    assert attention(c) == [(f["id"], None, "in review, but no PR that fixes it is linked")]


def test_clashes_with_open_prs_of_anybody(client):
    c, _, _ = client
    path = "crates/scx-num/src/hash.rs"
    f = new(c, files=[{"file_path": path}])
    other = new(c, files=[{"file_path": "crates/scx-num/src/hash_map.rs"}])
    sync(
        c,
        {"number": 1008, "title": "Move it", "author": "brett19", "files": [path, "crates/scx-base/src/lib.rs"]},
        {"number": 900, "state": "CLOSED", "files": [path]},
    )
    got = c.get(f"/api/findings/{f['id']}").json()
    assert got["clashing_prs"] == [1008] and got["heat"]["clashes_with_open_pr"]
    assert c.get(f"/api/findings/{other['id']}").json()["clashing_prs"] == []
    assert got["heat_score"] < c.get(f"/api/findings/{other['id']}").json()["heat_score"]

    def clash(*paths):
        return {p["number"]: p["files"] for p in c.get("/api/pulls/clashes", params={"path": paths}).json()}

    assert clash(path) == clash("crates\\scx-num\\src\\hash.rs") == {1008: [path]}
    assert clash("crates/scx-base/") == {1008: ["crates/scx-base/src/lib.rs"]}
    assert clash("crates/scx-num/src/hash") == clash("crates/scx_num/") == {}
    # One's own fix is no clash, and a sync without files keeps the known ones.
    sync(c, {"number": 1008})
    assert clash(path) == {1008: [path]}
    assert link(c, f["id"], 1008)["clashing_prs"] == []


# ─────────────────────────── status ───────────────────────────


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"status": "done"}, 400),
        ({"status": "wontfix"}, 400),
        ({"status": "wontfix", "status_reason": "  "}, 400),
        ({"status": "blocked"}, 400),
        ({"status": "done", "landed_commit": "cafe8b1dce"}, 200),
        ({"status": "done", "status_reason": "tested, no fault"}, 200),
        ({"status": "wontfix", "status_reason": "meant that way"}, 200),
        ({"status": "blocked", "status_reason": "parked"}, 200),
        ({"status": "in_review"}, 200),
    ],
)
def test_closing_needs_a_reason(client, change, code):
    c, _, _ = client
    f = new(c)
    assert c.patch(f"/api/findings/{f['id']}", json=change).status_code == code
    assert c.get(f"/api/findings/{f['id']}").json()["status"] == (change["status"] if code == 200 else "open")
    assert c.post("/api/findings", json={"title": "x", **change}).status_code == (201 if code == 200 else 400)


def test_landing_is_done_or_partial(client):
    c, _, _ = client
    whole, half = new(c)["id"], new(c)["id"]
    c.post(f"/api/findings/{whole}/claim", json={"by": "me"})
    got = c.post(f"/api/findings/{whole}/land", json={"commit": "cafe8b1dce"}).json()
    assert (got["status"], got["landed_commit"], got["claimed_by"]) == ("done", "cafe8b1dce", "")
    got = c.post(f"/api/findings/{half}/land", json={"commit": "cafe8b1dce", "remaining": "two copies"}).json()
    assert (got["status"], got["remaining"]) == ("partial", "two copies")
    assert ranked(c) == [half]
    assert c.post(f"/api/findings/{half}/land", json={"commit": "main"}).status_code == 422


def test_two_editors_notice_each_other(client):
    c, _, _ = client
    f = new(c)
    url = f"/api/findings/{f['id']}"
    a = c.patch(url, json={"plan": "A", "expected_revision": f["revision"]})
    assert a.status_code == 200 and a.json()["revision"] == f["revision"] + 1
    b = c.patch(url, json={"plan": "B", "expected_revision": f["revision"]})
    assert b.status_code == 409 and c.get(url).json()["plan"] == "A"
    # Without a revision it goes through, and saving nothing new counts no revision.
    assert c.patch(url, json={"plan": "B"}).json()["revision"] == f["revision"] + 2
    assert c.patch(url, json={"plan": "B", "tags": [], "crates": []}).json()["revision"] == f["revision"] + 2


# ─────────────────────────── claims and notes ───────────────────────────


def test_a_claim_is_for_one_and_runs_out(client):
    c, session, _ = client
    f = new(c)["id"]
    claim = lambda who: c.post(f"/api/findings/{f}/claim", json={"by": who})  # noqa: E731
    before = c.get(f"/api/findings/{f}").json()
    assert claim("a").json()["claimed_by"] == "a"
    assert claim("a").status_code == 200  # renewed
    assert claim("b").status_code == 409
    assert ranked(c) == ranked(c, me="b") == [] and ranked(c, me="a") == [f]
    after = c.get(f"/api/findings/{f}").json()
    assert (after["revision"], after["updated_at"]) == (before["revision"], before["updated_at"])
    assert c.post(f"/api/findings/{f}/release", json={"by": "b"}).status_code == 409

    with session() as db:
        db.get(Finding, f).claimed_at = workflow.now() - timedelta(hours=workflow.CLAIM_HOURS, minutes=1)
        db.commit()
    assert ranked(c) == [f]
    assert attention(c) == [(f, None, "the claim of a ran out")]
    assert claim("b").json()["claimed_by"] == "b"
    assert c.post(f"/api/findings/{f}/release", json={"by": "b"}).json()["claimed_by"] == ""
    c.patch(f"/api/findings/{f}", json={"status": "wontfix", "status_reason": "no"})
    assert claim("b").status_code == 409


def test_notes_are_kept_whole_and_exported(client):
    c, _, _ = client
    f = new(c, extra_md="## Evidence\n\nSeen twice.", remaining="one copy")["id"]
    text = "First line\n\n" + "long " * 200
    c.post(f"/api/findings/{f}/notes", json={"text": text, "author": "me"})
    for i in range(40):
        c.post(f"/api/findings/{f}/rank", json={"impact": i % 5 + 1})
    notes = [e for e in c.get(f"/api/findings/{f}").json()["events"] if e["event_type"] == "note"]
    assert [(n["detail"], n["author"]) for n in notes] == [(text.strip(), "me")]
    md = c.get(f"/api/export/md/{f}").text
    assert text.strip() in md and "Seen twice." in md and "**Left:** one copy" in md
    assert c.get("/api/findings", params={"q": "long long"}).json()[0]["id"] == f


# ─────────────────────────── freshness ───────────────────────────


def test_only_findings_whose_files_changed_are_stale(client, repo):
    c, _, _ = client
    repo("aaaaaaaaaa1", {"crates/x/a.rs": "a\n", "crates/x/b.rs": "b\n"})
    a = new(c, files=[{"file_path": "crates/x/a.rs"}])
    b = new(c, files=[{"file_path": "crates/x/b.rs"}])
    none = new(c)
    assert (a["freshness"], none["freshness"]) == ("fresh", "unknown")

    # Another commit with other line ends in one file and another text in the other.
    repo("bbbbbbbbbb2", {"crates/x/a.rs": "a\r\n", "crates/x/b.rs": "changed\n"})
    stale = c.get("/api/findings", params={"stale_only": True}).json()
    assert [(f["id"], f["changed_files"]) for f in stale] == [(b["id"], ["crates/x/b.rs"])]
    assert [loc["changed"] for loc in c.get(f"/api/findings/{b['id']}").json()["files"]] == [True]

    got = c.post(f"/api/findings/{b['id']}/verify").json()
    assert (got["freshness"], got["last_verified_commit"]) == ("fresh", "bbbbbbbbbb")
    assert c.get("/api/findings", params={"stale_only": True}).json() == []


def test_blob_ids_are_those_of_git(client, repo):
    text = b"fn main() {}\n"
    git = subprocess.run(["git", "hash-object", "--no-filters", "--stdin"], input=text, capture_output=True) if _git() else None
    want = git.stdout.decode().strip() if git else "f328e4d9d04c31d0d70d16d21a07d1613be9d577"
    assert blob_id(text) == blob_id(text.replace(b"\n", b"\r\n")) == want

    c, _, _ = client
    repo("aaaaaaaaaa1", {"crates/x/a.rs": text.decode()})
    f = new(c, files=[{"file_path": "crates/x/a.rs"}], baseline_commit="0123456789")
    assert f["freshness"] == "unknown"
    [todo] = c.get("/api/files/unverified").json()
    assert todo["commit"] == "0123456789"
    assert c.post("/api/files/hashes", json=[{"file_id": todo["file_id"], "blob": want}]).json() == {"recorded": 1}
    assert c.get(f"/api/findings/{f['id']}").json()["freshness"] == "fresh"
    # A recorded id is not replaced.
    assert c.post("/api/files/hashes", json=[{"file_id": todo["file_id"], "blob": "0" * 40}]).json() == {"recorded": 0}


def _git() -> bool:
    try:
        return subprocess.run(["git", "--version"], capture_output=True).returncode == 0
    except OSError:
        return False


def test_paths_outside_the_repository_are_not_read(client, repo):
    c, _, tmp = client
    (tmp / "secret.rs").write_text("x")
    repo("aaaaaaaaaa1", {"crates/x/a.rs": "a"})
    f = new(c, files=[{"file_path": "../secret.rs"}])
    assert f["freshness"] == "unknown"


# ─────────────────────────── relations ───────────────────────────


def test_dependencies_cannot_go_in_a_circle(client):
    c, _, _ = client
    a, b, d = (new(c)["id"] for _ in range(3))
    rel = lambda x, y, k="depends_on": c.post("/api/relations", json={"from_id": x, "to_id": y, "kind": k})  # noqa: E731
    assert rel(a, b).status_code == rel(b, d).status_code == 201
    assert rel(d, a).status_code == 400
    assert rel(d, a, "related").status_code == 201


# ─────────────────────────── scan reports ───────────────────────────


def clone(a: str, b: str, lines: int, text: str, similarity: float = 0.95) -> dict:
    side = lambda n: {"name": n, "startLoc": {"line": 1}, "endLoc": {"line": lines}}  # noqa: E731
    return {"firstFile": side(a), "secondFile": side(b), "lines": lines, "tokens": 9, "fragment": text, "similarity": similarity}


def write_clones(tmp, *dups):
    d = tmp / "reports" / "jscpd" / "semantic"
    d.mkdir(parents=True, exist_ok=True)
    (d / "jscpd-report.json").write_text(json.dumps({"duplicates": dups}), encoding="utf-8")


def ingest(c, tool, **more):
    return c.post("/api/leads/ingest", json={"tools": [tool], **more}).json()


def test_the_longest_copies_come_first_wherever_they_stand(client):
    c, _, tmp = client
    small = [clone(f"scx-a/src/s{i}.rs", "scx-b/src/x.rs", 25, f"s{i}") for i in range(200)]
    write_clones(tmp, *small, clone("scx-a/src/big.rs", "scx-b/src/big.rs", 900, "big"))
    assert ingest(c, "jscpd", limit_per_tool=1)["left_over"] == {"jscpd": 200}
    [lead] = c.get("/api/leads").json()
    assert "900 lines" in lead["title"]


def test_a_long_function_like_a_short_one_is_a_short_copy(client):
    c, _, tmp = client
    odd = clone("scx-a/src/long.rs", "scx-b/src/short.rs", 1500, "odd", 0.96)
    odd["secondFile"]["endLoc"]["line"] = 25
    write_clones(tmp, odd, clone("scx-a/src/x.rs", "scx-b/src/x.rs", 100, "real"))
    ingest(c, "jscpd")
    assert sorted(x["title"].split(")")[0] for x in c.get("/api/leads").json()) == [
        "Code clone (100 lines", "Code clone (25 lines",
    ]


def test_a_copy_meets_the_finding_about_the_same_lines(client):
    c, _, tmp = client
    f = new(c, files=[{"file_path": "crates/scx-a/src/x.rs", "start_line": 5, "end_line": 9}])
    write_clones(tmp, clone("scx-a/src/x.rs", "scx-b/src/y.rs", 30, "t"))
    ingest(c, "jscpd")
    [lead] = c.get("/api/leads").json()
    assert {(x["file_path"], x["crate_name"]) for x in lead["files"]} == {
        ("crates/scx-a/src/x.rs", "scx-a"), ("crates/scx-b/src/y.rs", "scx-b"),
    }
    [hit] = c.get("/api/collisions").json()
    assert hit["finding"]["id"] == f["id"]


def test_each_ingest_goes_on_where_the_last_one_stopped(client):
    c, _, tmp = client
    write_clones(tmp, *(clone(f"scx-a/src/{i}.rs", "scx-b/src/x.rs", 100 + i, f"t{i}") for i in range(5)))
    runs = [ingest(c, "jscpd", limit_per_tool=2) for _ in range(4)]
    assert [r["created_count"] for r in runs] == [2, 2, 1, 0]
    assert [r["left_over"] for r in runs] == [{"jscpd": 3}, {"jscpd": 1}, {}, {}]


def test_copies_are_told_apart_and_known_again(client):
    c, _, tmp = client
    a, b = "scx-a/src/x.rs", "scx-b/src/y.rs"
    write_clones(tmp, clone(a, b, 30, "one"), clone(a, b, 30, "two"), clone(a, b, 30, "chance", 0.7))
    assert ingest(c, "jscpd")["created_count"] == 2
    moved = clone(b, a, 31, "one\n")  # the same text, a line longer and named the other way round
    write_clones(tmp, moved)
    assert ingest(c, "jscpd")["created_count"] == 0
    assert ingest(c, "jscpd", min_similarity=0.5)["created_count"] == 0


def test_complexity_leaves_closures_out(client):
    c, _, tmp = client
    d = tmp / "reports" / "rca" / "metrics"
    d.mkdir(parents=True)
    fn = lambda name, cog, *inner: {  # noqa: E731
        "name": name, "kind": "function", "start_line": 1, "end_line": 9, "spaces": list(inner),
        "metrics": {"cognitive": {"sum": cog}, "cyclomatic": {"sum": 1}, "loc": {"ploc": 9}},
    }
    (d / "a.json").write_text(
        json.dumps({"name": "crates/scx-a/src/a.rs", "kind": "unit", "spaces": [fn("big", 90, fn("<anonymous>", 60))]})
    )
    ingest(c, "rca")
    assert [x["files"][0]["symbol"] for x in c.get("/api/leads").json()] == ["big"]


def test_a_dismissed_lead_says_why_and_stays_away(client):
    c, _, tmp = client
    write_clones(tmp, clone("scx-a/src/x.rs", "scx-b/src/y.rs", 30, "t"))
    ingest(c, "jscpd")
    assert c.post("/api/leads/1/dismiss", json={"reason": "chance"}).json()["status_reason"] == "chance"
    assert ingest(c, "jscpd")["created_count"] == 0
    assert c.post("/api/leads/1/dismiss").status_code == 200


def test_dismissed_crap_does_not_block_rca_and_rca_enriches_with_crap(client):
    c, _, tmp = client
    crap_dir = tmp / "reports" / "crap"
    crap_dir.mkdir(parents=True)
    (crap_dir / "crap-default-lib.json").write_text(
        json.dumps(
            {
                "entries": [
                    {
                        "crate": "scx-make",
                        "file": "scx-make/src/sweep/cornered.rs",
                        "line": 2521,
                        "function": "swept",
                        "crap": 3734.27,
                        "cyclomatic": 192,
                        "coverage": 54.2,
                    }
                ]
            }
        )
    )
    rca_dir = tmp / "reports" / "rca" / "metrics"
    rca_dir.mkdir(parents=True)
    (rca_dir / "cornered.rs.json").write_text(
        json.dumps(
            {
                "name": "crates/scx-make/src/sweep/cornered.rs",
                "kind": "unit",
                "spaces": [
                    {
                        "name": "swept",
                        "kind": "function",
                        "start_line": 2521,
                        "end_line": 4151,
                        "metrics": {
                            "cognitive": {"sum": 683.0},
                            "cyclomatic": {"sum": 535.0},
                            "loc": {"ploc": 1364.0},
                        },
                        "spaces": [],
                    }
                ],
            }
        )
    )
    # 1. Ingest CRAP lead; active CRAP lead blocks duplicate RCA lead.
    assert ingest(c, "crap", min_crap=15.0)["created_count"] == 1
    assert ingest(c, "rca", min_cognitive=100.0)["created_count"] == 0
    # 2. Dismiss CRAP lead; RCA lead from the other tool is now allowed and enriched with CRAP/cov.
    assert c.post("/api/leads/1/dismiss", json={"reason": "unread"}).status_code == 200
    res = ingest(c, "rca", min_cognitive=100.0)
    assert res["created_count"] == 1
    leads = c.get("/api/leads?source=rust-code-analysis").json()
    assert len(leads) == 1
    assert "CRAP=3734.3" in leads[0]["summary"]
    assert "lib_cov=54.2%" in leads[0]["summary"]
    assert "test-gap" in leads[0]["suggested_tags"]
    metrics = json.loads(leads[0]["metrics_json"])
    assert metrics["crap_coverage"] == 54.2
    # 3. Dismissing the RCA lead keeps RCA from re-ingesting via fingerprint.
    assert c.post(f"/api/leads/{leads[0]['id']}/dismiss", json={"reason": "checked"}).status_code == 200
    assert ingest(c, "rca", min_cognitive=100.0)["created_count"] == 0


# ─────────────────────────── markdown ───────────────────────────

MD = "# bugs-0001: T\n\n- **Status:** `open`, waits for #1008\n- **Severity:** Low\n\n## Problem\n\n{}\n\n## Evidence\n\nSeen.\n"


def test_an_import_takes_changes_but_overwrites_no_edit(client):
    c, _, tmp = client
    (tmp / "md").mkdir()
    file = tmp / "md" / "bugs-0001-t.md"
    run = lambda **q: c.post("/api/import/md", params=q).json()  # noqa: E731
    get = lambda: c.get("/api/findings/bugs-0001").json()  # noqa: E731

    file.write_text(MD.format("One"), encoding="utf-8")
    assert run()["created"] == 1
    got = get()
    assert got["problem"] == "One" and "Seen." in got["extra_md"] and got["waits_for_prs"] == [1008]
    assert (run()["skipped"], run()["conflicts"]) == (1, [])

    file.write_text(MD.format("Two"), encoding="utf-8")
    assert run()["updated"] == 1 and get()["problem"] == "Two"

    # Edited here: an unchanged file leaves it alone, a changed one is a conflict.
    c.patch("/api/findings/bugs-0001", json={"problem": "Mine"})
    assert (run()["updated"], run()["conflicts"]) == (0, []) and get()["problem"] == "Mine"
    file.write_text(MD.format("Three"), encoding="utf-8")
    assert run()["conflicts"] == ["bugs-0001"] and get()["problem"] == "Mine"
    assert run(overwrite=True)["updated"] == 1 and get()["problem"] == "Three"


def test_everything_can_be_taken_out(client):
    c, _, _ = client
    new(c, "Fix `foo`: the 2nd / third")
    new(c, "Gone", status="wontfix", status_reason="no")
    files = c.get("/api/export/md").json()
    assert sorted(files) == ["finding-0001-fix-foo-the-2nd-third.md", "finding-0002-gone.wontfix.md"]
    assert "**Why:** no" in files["finding-0002-gone.wontfix.md"]
    data = c.get("/api/backup").json()
    assert len(data["tables"]["findings"]) == 2 and data["tables"]["schema_migrations"]


def test_dependency_tree_and_execution_order(client):
    c, _, _ = client
    # Diamond DAG: A depends on B and C; both B and C depend on D.
    a = new(c, "Split monolith A")["id"]
    b = new(c, "Helper B")["id"]
    c_id = new(c, "Helper C")["id"]
    d = new(c, "Leaf helper D")["id"]
    for src, dst, why in [(a, b, "needs B"), (a, c_id, "needs C"), (b, d, "needs D"), (c_id, d, "also needs D")]:
        assert c.post("/api/relations", json={"from_id": src, "to_id": dst, "kind": "depends_on", "reason": why}).status_code == 201

    deps = c.get(f"/api/findings/{a}/deps").json()
    assert deps["progress"] == {"total_prereqs": 3, "done_prereqs": 0, "open_prereqs": 3, "ready_now_ids": [d]}
    order_ids = [n["id"] for n in deps["execution_order"]]
    assert order_ids[0] == d and order_ids[-1] == a and set(order_ids[1:3]) == {b, c_id}
    # Shared node D is expanded once and flagged already_shown on the second branch.
    shown_flags = [ch["already_shown"] for p in deps["prerequisites"] for ch in p["children"] if ch["id"] == d]
    assert sorted(shown_flags) == [False, True]

    # Mark leaf D done: progress updates to 1/3 and both B and C become ready_now.
    assert c.patch(f"/api/findings/{d}", json={"status": "done", "status_reason": "landed"}).status_code == 200
    deps2 = c.get(f"/api/findings/{a}/deps").json()
    assert deps2["progress"] == {"total_prereqs": 3, "done_prereqs": 1, "open_prereqs": 2, "ready_now_ids": [b, c_id]}
    assert [n["id"] for n in deps2["execution_order"]][-1] == a
    assert d not in [n["id"] for n in deps2["execution_order"]]

    # Dependents view from D shows B, C and A above it.
    d_deps = c.get(f"/api/findings/{d}/deps").json()
    assert {n["id"] for n in d_deps["dependents"]} == {b, c_id}
