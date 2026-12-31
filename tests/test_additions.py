"""What the web pages asked for on top of the lists: more fields, orders and filters. What was there
before stays as it was."""

from datetime import datetime, timedelta

from sqlalchemy import select

from app import workflow
from app.models import Finding, FindingFile, PullRequest
from tests.test_pages import page
from tests.test_workflow import link, new, sync

RANK = ("impact", "confidence", "effort", "conflict_risk", "maintainer_signal")


def test_a_relation_says_when_it_was_added(client):
    c, _, _ = client
    a, b = new(c, "One")["id"], new(c, "Two")["id"]
    body = {"from_id": a, "to_id": b, "kind": "related", "reason": "alike"}
    assert c.post("/api/relations", json=body).status_code == 201
    [row] = c.get("/api/relations").json()
    assert datetime.fromisoformat(row.pop("created_at")).year >= 2026
    assert row == {
        "id": 1,
        "from_id": a,
        "from_title": "One",
        "from_status": "open",
        "kind": "related",
        "to_id": b,
        "to_title": "Two",
        "to_status": "open",
        "reason": "alike",
    }


# ─────────────────────────── attention ───────────────────────────


def one_of_each(c, session) -> list[int]:
    """Findings that give every kind of thing to do, the first one three of them (PR 5)."""
    ids = [new(c, f"Finding {i}")["id"] for i in range(7)]
    for fid, number, role in [
        (ids[0], 5, "fixes"),
        (ids[1], 6, "fixes"),
        (ids[2], 7, "fixes"),
        (ids[3], 8, "waits_for"),
        (ids[4], 9, "waits_for"),
    ]:
        link(c, fid, number, role)
    wrote = {"maintainer_note": "Nice", "maintainer_at": "2026-01-02T10:00:00Z"}
    sync(
        c,
        {"number": 5, "ci": "fail", "unresolved": 2, **wrote},
        {"number": 6, "state": "CLOSED", "landed_commit": "cafe8b1dce"},
        {"number": 7, "state": "CLOSED"},
        {"number": 8, "state": "MERGED"},
        {"number": 9, "state": "CLOSED"},
    )
    assert c.patch(f"/api/findings/{ids[5]}", json={"status": "in_review"}).status_code == 200
    assert c.post(f"/api/findings/{ids[6]}/claim", json={"by": "a"}).status_code == 200
    with session() as db:
        db.get(Finding, ids[6]).claimed_at = workflow.now() - timedelta(hours=workflow.CLAIM_HOURS, minutes=1)
        db.commit()
    return ids


def test_each_thing_to_do_has_a_kind(client):
    c, session, _ = client
    ids = one_of_each(c, session)
    rows = c.get("/api/attention").json()
    assert [(r["rank"], r["kind"], r["finding_id"], r["pr_number"], r["what"]) for r in rows] == [
        (0, "ci", ids[0], 5, "CI failed"),
        (1, "review", ids[0], 5, "2 open review thread(s)"),
        (1, "landed", ids[1], 6, "its fix is on main: check that it covers everything, then `land` it"),
        (1, "closed", ids[2], 7, "its PR was closed, and no commit of it was found on main"),
        (2, "maintainer_wrote", ids[0], 5, "a maintainer wrote"),
        (2, "can_start", ids[3], 8, "the PR it waited for has landed, so it can start"),
        (2, "waits_for_closed", ids[4], 9, "the PR it waits for was closed, and no commit of it was found on main"),
        (3, "no_pr", ids[5], None, "in review, but no PR that fixes it is linked"),
        (4, "claim_ran_out", ids[6], None, "the claim of a ran out"),
    ]
    before = {"rank", "what", "detail", "finding_id", "legacy_id", "title", "status", "pr_number"}
    assert all(set(r) == before | {"kind"} for r in rows)


def test_news_marked_as_seen_say_when(client):
    c, session, _ = client
    one_of_each(c, session)
    seen_at = c.post("/api/pulls/5/seen").json()["seen_at"]
    rows = c.get("/api/attention", params={"include_seen": True}).json()
    # What a maintainer wrote before the mark is not listed again, as before
    assert {(r["kind"], r["seen_at"]) for r in rows if r["pr_number"] == 5} == {("ci", seen_at), ("review", seen_at)}
    assert {r["seen_at"] for r in rows if r["pr_number"] != 5} == {None}
    # Something new there: the mark no longer holds
    sync(c, {"number": 5, "ci": "pass", "unresolved": 3})
    rows = c.get("/api/attention", params={"include_seen": True}).json()
    assert [(r["kind"], r["seen_at"]) for r in rows if r["pr_number"] == 5] == [("review", None)]


def test_the_number_of_things_to_do(client):
    c, session, _ = client

    def count() -> int:
        got = c.get("/api/attention/count").json()
        rows = c.get("/api/attention").json()
        things = {(r["pr_number"] or f"F{r['finding_id']}", r["what"]) for r in rows}
        assert got == {"count": len(things)}
        return got["count"]

    new(c, "Nothing to do here")
    assert count() == 0
    ids = one_of_each(c, session)
    assert count() == 9
    # It is kept between requests, but not past a change
    assert c.post("/api/pulls/5/seen").status_code == 200
    assert count() == 6
    assert c.patch(f"/api/findings/{ids[5]}", json={"status": "open"}).status_code == 200
    assert count() == 5


def test_a_pull_request_of_two_findings_is_one_thing_to_do(client):
    c, _, _ = client
    first, second = new(c, "One half")["id"], new(c, "The other half")["id"]
    link(c, first, 7)
    link(c, second, 7)
    sync(c, {"number": 7, "ci": "fail"})
    rows = c.get("/api/attention").json()
    assert [(r["finding_id"], r["pr_number"], r["what"]) for r in rows] == [
        (first, 7, "CI failed"),
        (second, 7, "CI failed"),
    ]
    assert c.get("/api/attention/count").json() == {"count": 1}


# ─────────────────────────── crates, leads ───────────────────────────


def test_every_crate_with_its_findings(client):
    c, _, _ = client
    many = [f"scx-{i:02}" for i in range(21)]
    new(c, "In many crates", crates=many)
    new(c, "Finished", crates=["scx-00", "scx-old"], status="wontfix", status_reason="meant that way")
    got = c.get("/api/stats").json()
    assert got["crates_all"] == [
        {"name": "scx-00", "active": 1, "total": 2},
        *({"name": name, "active": 1, "total": 1} for name in many[1:]),
        {"name": "scx-old", "active": 0, "total": 1},
    ]
    # The short list is still the 20 with the most unfinished findings
    top = got["top_active_crates"]
    assert len(top) == 20 and all(x["count"] == 1 and x["crate"] in many for x in top)


def test_a_source_is_matched_whole_or_in_part(client):
    c, _, _ = client

    def lead(source):
        return c.post("/api/leads", json={"title": "Seen", "source": source}).json()["id"]

    a, b = lead("review"), lead("review of scx-num")
    assert page(c, "/api/leads", source="review") == ([b, a], 2)
    assert page(c, "/api/leads", source_is="review") == ([a], 1)
    assert page(c, "/api/leads", source_is="review of scx-num") == ([b], 1)
    assert page(c, "/api/leads", source_is="rev") == ([], 0)


def test_a_lead_asked_for_by_its_number_comes_first(client):
    c, _, _ = client
    one, two, three = (
        c.post("/api/leads", json={"title": title}).json()["id"] for title in ("Seen", "Same as L-1", "Line 1")
    )
    assert one == 1
    assert page(c, "/api/leads", q="1") == ([one, three, two], 3)
    assert page(c, "/api/leads", q="L-1") == page(c, "/api/leads", q="l-1") == ([one, two], 2)
    # On the first page only, and whatever the order
    assert page(c, "/api/leads", q="1", limit=1) == ([one], 3)
    assert page(c, "/api/leads", q="1", limit=1, offset=1) == ([three], 3)
    assert page(c, "/api/leads", q="1", sort="title", dir="asc") == ([one, three, two], 3)
    # Words are searched as before, and the other filters still hold
    assert page(c, "/api/leads", q="se") == ([one], 1)
    assert page(c, "/api/leads", q="s") == ([two, one], 2)
    assert page(c, "/api/leads") == ([three, two, one], 3)
    assert c.post(f"/api/leads/{one}/dismiss").status_code == 200
    assert page(c, "/api/leads", q="1") == ([three, two], 2)
    assert page(c, "/api/leads", q="1", status="all") == ([one, three, two], 3)


# ─────────────────────────── pull requests ───────────────────────────


def test_pull_requests_in_other_orders(client):
    c, session, _ = client
    new(c, "A finding", pr_number=25)  # known by its number alone
    landed = {"state": "CLOSED", "landed_commit": "cafe8b1dce"}
    sync(
        c,
        {"number": 20, "title": "Rename things", "author": "bob", "maintainer_at": "2026-03-03T10:00:00Z", **landed},
        {"number": 10, "title": "fix the sweep", "author": "ann", "maintainer_at": "2026-03-01T10:00:00Z"},
        {"number": 40, "state": "CLOSED", "title": "Another", "author": "cid"},
        {"number": 30, "state": "DRAFT", "title": "Sweep again", "author": "Bob"},
    )
    with session() as db:
        for day, number in enumerate((20, 10, 40, 30), start=1):
            db.get(PullRequest, number).synced_at = datetime(2026, 3, day)
        db.commit()

    def pulls(total=None, **q):
        r = c.get("/api/pulls", params=q)
        assert r.status_code == 200, r.text
        assert int(r.headers["X-Total-Count"]) == (total or len(r.json()))
        return [p["number"] for p in r.json()]

    assert pulls() == pulls(sort="number") == pulls(dir="desc") == [40, 30, 25, 20, 10]
    assert pulls(dir="asc") == [10, 20, 25, 30, 40]
    # What has no value is last in both directions, and equal ones have the newest first
    assert pulls(sort="title") == [40, 10, 20, 30, 25]
    assert pulls(sort="title", dir="desc") == [30, 20, 10, 40, 25]
    assert pulls(sort="author") == [10, 30, 20, 40, 25]
    assert pulls(sort="author", dir="desc") == [40, 30, 20, 10, 25]
    assert pulls(sort="state") == [10, 30, 40, 20, 25]
    assert pulls(sort="state", dir="desc") == [20, 40, 30, 10, 25]
    assert pulls(sort="wrote") == [20, 10, 40, 30, 25]
    assert pulls(sort="wrote", dir="asc") == [10, 20, 40, 30, 25]
    assert pulls(sort="synced") == [30, 40, 10, 20, 25]
    assert pulls(sort="synced", dir="asc") == [20, 10, 40, 30, 25]
    assert pulls(total=5, sort="title", limit=2, offset=1) == [10, 20]
    assert c.get("/api/pulls", params={"sort": "colour"}).status_code == 422
    assert c.get("/api/pulls", params={"dir": "up"}).status_code == 422

    assert pulls(state="unsynced") == [25]
    assert pulls(state="unsynced,open") == [30, 25, 10]
    assert pulls(state="open") == [30, 10]
    sync(c, {"number": 25})
    assert pulls(state="unsynced") == []


# ─────────────────────────── one finding ───────────────────────────


def test_each_file_says_whether_it_changed(client, repo):
    c, session, tmp = client
    names = [f"crates/x/{n}.rs" for n in "abcd"]
    repo("aaaaaaaaaa1", dict.fromkeys(names, "old\n"))
    f = new(c, files=[{"file_path": n} for n in names])
    assert {x["freshness"] for x in f["files"]} == {"fresh"}

    # One file changes, one goes away, and of one nothing was recorded
    (tmp / "repo" / names[2]).unlink()
    repo("bbbbbbbbbb2", {names[1]: "new\n"})
    with session() as db:
        db.scalars(select(FindingFile).where(FindingFile.file_path == names[3])).one().verified_hash = ""
        db.commit()
    got = c.get(f"/api/findings/{f['id']}").json()
    assert {x["file_path"]: (x["freshness"], x["changed"]) for x in got["files"]} == {
        names[0]: ("fresh", False),
        names[1]: ("changed", True),
        names[2]: ("changed", True),
        names[3]: ("unknown", False),
    }
    assert got["freshness"] == "changed" and got["changed_files"] == names[1:3]


def test_without_a_repository_no_file_is_called_fresh(client):
    c, _, _ = client
    [file] = new(c, files=[{"file_path": "crates/x/a.rs"}])["files"]
    assert (file["freshness"], file["changed"]) == ("unknown", False)


def test_a_finding_says_which_rank_values_were_given(client):
    c, _, _ = client
    f = new(c, severity="high")
    url = f"/api/findings/{f['id']}"
    assert f["rank_given"] == dict.fromkeys(RANK, False)
    # The same number as the derived one, and a zero, are given all the same
    assert f["heat"]["impact"] == 4 and f["heat"]["maintainer_signal"] == 0
    got = c.post(f"{url}/rank", json={"impact": 4, "maintainer_signal": 0}).json()
    assert got["rank_given"] == dict.fromkeys(RANK, False) | {"impact": True, "maintainer_signal": True}
    assert got["heat"] == f["heat"]
    # Taken back, it is derived again
    got = c.patch(url, json={"impact": None}).json()
    assert got["rank_given"] == dict.fromkeys(RANK, False) | {"maintainer_signal": True}
