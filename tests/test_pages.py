"""Lists in pages, with several filter values and an order; the web app; the commit of the repository."""

import os
import threading
import time

from app import freshness, main as app_main, repo as app_repo
from tests.test_workflow import new


def page(c, url="/api/findings", **q):
    r = c.get(url, params=q)
    assert r.status_code == 200, r.text
    return [x["id"] for x in r.json()], int(r.headers["X-Total-Count"])


def test_findings_come_in_pages_with_the_total(client):
    c, _, _ = client
    made = [
        new(c, f"Finding {i}", severity=sev)["id"] for i, sev in enumerate(["low", "high", "medium", "critical", "low"])
    ]
    assert page(c, sort="id") == (made, 5)
    assert page(c, sort="id", limit=2) == (made[:2], 5)
    assert page(c, sort="id", limit=2, offset=2) == (made[2:4], 5)
    assert page(c, sort="id", limit=2, offset=4) == (made[4:], 5)
    assert page(c, sort="id", offset=9) == ([], 5)
    assert page(c, sort="id", dir="desc", limit=2) == (made[:-3:-1], 5)
    # The usual order of a column, and the other way round
    by_severity = [made[3], made[1], made[2], made[0], made[4]]
    assert page(c, sort="severity")[0][:3] == by_severity[:3]
    assert page(c, sort="severity", dir="asc")[0][-3:] == by_severity[2::-1]
    assert page(c, sort="title", dir="desc")[0] == made[::-1]
    assert c.get("/api/findings", params={"sort": "colour"}).status_code == 422
    # The answer is still a plain list, as the command line reads it
    assert isinstance(c.get("/api/findings").json(), list)


def test_a_filter_takes_several_values(client):
    c, _, _ = client
    bug = new(c, "A bug", tags=["bug"], severity="high", crates=["scx-num"])["id"]
    perf = new(c, "A slow spot", tags=["perf"], severity="low", crates=["scx-make"])["id"]
    clone = new(c, "A copy", tags=["clone"], severity="low", crates=["scx-make"])["id"]
    assert (
        c.patch(f"/api/findings/{clone}", json={"status": "wontfix", "status_reason": "meant to be"}).status_code == 200
    )
    assert page(c, sort="id", tag="bug,perf") == ([bug, perf], 2)
    assert page(c, sort="id", status="open,wontfix") == ([bug, perf, clone], 3)
    assert page(c, sort="id", status="wontfix") == ([clone], 1)
    assert page(c, sort="id", severity="low,critical") == ([perf, clone], 2)
    assert page(c, sort="id", crate="scx-make, scx-num", status="open") == ([bug, perf], 2)
    # A finding is found by its number as it is written to a person
    assert page(c, q=f"F{perf}") == ([perf], 1)


def test_leads_come_in_pages_with_the_total(client):
    c, _, _ = client

    def lead(title, **more):
        return c.post("/api/leads", json={"title": title, **more}).json()["id"]

    a = lead("Long function", source="rca", suggested_tags=["debt"])
    b = lead("Copied loop", source="jscpd", suggested_tags=["clone", "debt"])
    d = lead("Untested branch", source="crap", suggested_tags=["test-gap"], files=[{"file_path": "crates/x/src/a.rs"}])
    assert c.post(f"/api/leads/{a}/dismiss", json={"reason": "fine as it is"}).status_code == 200

    assert page(c, "/api/leads") == ([d, b], 2)  # new ones, the newest first
    assert page(c, "/api/leads", status="all", limit=2) == ([d, b], 3)
    assert page(c, "/api/leads", status="all", limit=2, offset=2) == ([a], 3)
    assert page(c, "/api/leads", status="all", sort="id", dir="asc") == ([a, b, d], 3)
    assert page(c, "/api/leads", status="new,dismissed", tag="debt") == ([b, a], 2)
    assert page(c, "/api/leads", tag="deb") == ([], 0)  # a whole tag, not a part of one
    assert page(c, "/api/leads", status="all", source="jscpd") == ([b], 1)
    assert page(c, "/api/leads", q="a.rs") == ([d], 1)
    assert page(c, "/api/leads", status="all", q=f"L-{a}") == ([a], 1)
    assert c.get("/api/leads/facets").json() == {
        "by_status": {"dismissed": 1, "new": 2},
        "by_source": {"crap": 1, "jscpd": 1, "rca": 1},
        "total": 3,
        "by_tag": {"clone": 1, "debt": 2, "test-gap": 1},
    }


def test_pull_requests_can_be_searched_and_paged(client):
    c, _, _ = client
    f = new(c, "A finding", pr_number=30)["id"]
    body = [
        {"number": 10, "state": "OPEN", "title": "Fix the sweep", "author": "ann"},
        {"number": 20, "state": "CLOSED", "title": "Rename things", "author": "bob", "landed_commit": "cafe8b1dce"},
        {"number": 30, "state": "DRAFT", "title": "Sweep again", "author": "bob"},
    ]
    assert c.post("/api/pulls/sync", json=body).status_code == 200

    def pulls(**q):
        r = c.get("/api/pulls", params=q)
        return [p["number"] for p in r.json()], int(r.headers["X-Total-Count"])

    assert pulls() == ([30, 20, 10], 3)  # all of them, as `sync-github` wants it
    assert pulls(state="open") == ([30, 10], 2)
    assert pulls(state="closed,draft") == ([30, 20], 2)
    assert pulls(state="landed") == ([20], 1)
    assert pulls(q="sweep") == ([30, 10], 2)
    assert pulls(q="bob", limit=1) == ([30], 2)
    assert pulls(q="bob", limit=1, offset=1) == ([20], 2)
    assert pulls(q="#20") == ([20], 1)
    assert pulls(linked=True) == ([30], 1)
    assert c.get("/api/pulls", params={"linked": True}).json()[0]["findings"] == [
        {"id": f, "role": "fixes", "status": "open"}
    ]


def test_the_web_app_answers_at_every_address_inside_it(client, monkeypatch, tmp_path):
    c, _, _ = client
    built = tmp_path / "web"
    monkeypatch.setattr(app_main, "APP_DIR", built)
    assert c.get("/app/").status_code == 404 and "npm run build" in c.get("/app/").json()["detail"]
    built.mkdir()
    (built / "index.html").write_text("<app-root>", encoding="utf-8")
    (built / "media").mkdir()
    # Both shapes of hash that the build gives
    kept = ["styles-4CDUQMXE.css", "chunk-772WscnG.js", "chunk-B8mPt1-U.js", "chunk-CJCzVIS_.js", "chunk-BnoumeL-.js"]
    # The start file, whose content can change under the same name, and names without a hash
    asked = ["main-27UITTPF.js", "main.js", "app-settings.js"]
    asked += ["favicon.ico", "3rdpartylicenses.txt", "media/some-font.woff2"]
    for name in kept + asked:
        (built / name).write_text(name, encoding="utf-8")
    (tmp_path / "secret.txt").write_text("no", encoding="utf-8")
    for address in ("/app", "/app/", "/app/index.html", "/app/map", "/app/findings/13"):
        r = c.get(address)
        assert (r.status_code, r.text, r.headers["cache-control"]) == (200, "<app-root>", "no-cache"), address
    for names, keep in ((kept, "public, max-age=31536000, immutable"), (asked, "no-cache")):
        for name in names:
            r = c.get(f"/app/{name}")
            assert (r.status_code, r.text, r.headers["cache-control"]) == (200, name, keep), name
    # A file that is not there is missing, not the start page; and nothing outside is given out
    assert c.get("/app/chunk-00000000.js").status_code == 404
    assert c.get("/app/..%2Fsecret.txt").status_code == 404
    # The addresses of the pages before it end there too
    assert c.get("/").text == c.get("/finding/13").text == "<app-root>"


def test_a_file_that_the_browser_has_is_not_sent_again(client, monkeypatch, tmp_path):
    c, _, _ = client
    monkeypatch.setattr(app_main, "APP_DIR", tmp_path)
    files = {
        "/app/findings/13": (tmp_path / "index.html", "no-cache"),
        "/app/main-27UITTPF.js": (tmp_path / "main-27UITTPF.js", "no-cache"),
        "/app/chunk-B8mPt1-U.js": (tmp_path / "chunk-B8mPt1-U.js", "public, max-age=31536000, immutable"),
    }
    earlier, later = "Mon, 01 Jan 2024 00:00:00 GMT", "Fri, 01 Jan 2100 00:00:00 GMT"
    for address, (file, keep) in files.items():
        file.write_text("first", encoding="utf-8")
        os.utime(file, (1_750_000_000, 1_750_000_000))
        first = c.get(address)
        assert (first.status_code, first.text) == (200, "first"), address
        etag, changed = first.headers["etag"], first.headers["last-modified"]

        has_it = [{"If-None-Match": tag} for tag in (etag, f"W/{etag}", f'"other", {etag}', "*")]
        has_it += [{"If-Modified-Since": when} for when in (changed, later)]
        # The ETag decides if both are sent
        has_it.append({"If-None-Match": etag, "If-Modified-Since": earlier})
        for headers in has_it:
            r = c.get(address, headers=headers)
            assert (r.status_code, r.content) == (304, b""), (address, headers)
            same = (r.headers["etag"], r.headers["last-modified"], r.headers["cache-control"])
            assert same == (etag, changed, keep), (address, headers)

        needs_it = [{"If-None-Match": '"other"'}, {"If-None-Match": '"other"', "If-Modified-Since": later}]
        needs_it += [{"If-Modified-Since": when} for when in (earlier, "yesterday")]
        for headers in needs_it:
            r = c.get(address, headers=headers)
            assert (r.status_code, r.text, r.headers["etag"]) == (200, "first", etag), (address, headers)

        # Another content of the same length: the time tells
        file.write_text("other", encoding="utf-8")
        os.utime(file, (1_750_000_060, 1_750_000_060))
        for headers in ({"If-None-Match": etag}, {"If-Modified-Since": changed}):
            r = c.get(address, headers=headers)
            assert (r.status_code, r.text) == (200, "other"), (address, headers)
            assert r.headers["etag"] != etag, address


def test_the_addresses_of_the_old_pages_lead_into_the_web_app(client):
    c, _, _ = client
    ways = {
        "/": "/app/",
        "/old": "/app/",
        "/new": "/app/",
        "/finding/13": "/app/findings/13",
        "/finding/bugs-0013": "/app/findings/bugs-0013",
        "/finding/%2313%3Fa%20b": "/app/findings/%2313%3Fa%20b",
    }
    # A browser that once asked for the old pages still sends the cookie of that time
    for headers in ({}, {"Cookie": "ui=old"}):
        for address, target in ways.items():
            r = c.get(address, headers=headers, follow_redirects=False)
            assert (r.status_code, r.headers["location"]) == (307, target), address
            assert not {"set-cookie", "cache-control"} & set(r.headers), address
    assert not {"/", "/old", "/new", "/finding/{finding_ref}"} & set(c.get("/openapi.json").json()["paths"])
    # The app is at `/app` alone
    for address in ("/static/", "/static/index.html", "/static/finding.html", "/static/app/index.html"):
        assert c.get(address).status_code == 404, address


def test_health_says_which_code_runs(client, monkeypatch):
    c, _, _ = client
    rest = {
        "status": "ok",
        "findings": 0,
        "leads": 0,
        "dialect": "sqlite",
        "repo_head": "",
        "schema_version": app_main.LATEST,
    }
    monkeypatch.setattr(app_main, "REVISION", "7b35b74")
    assert c.get("/api/health").json() == {**rest, "revision": "7b35b74"}
    # Not set, or set to nothing
    monkeypatch.setattr(app_main, "REVISION", "")
    assert c.get("/api/health").json() == {**rest, "revision": None}


def commit(root, sha):
    (root / ".git").mkdir(parents=True, exist_ok=True)
    (root / ".git" / "HEAD").write_text(sha, encoding="utf-8")


def test_the_commit_is_read_once_and_then_by_the_thread(tmp_path, monkeypatch):
    monkeypatch.setattr(app_repo, "POLL_SECONDS", 0.05)
    watch, seen = app_repo.Watch(), []
    done = threading.Event()
    watch.on_change = lambda repo, head: (seen.append(head), done.set())
    commit(tmp_path, "aaaaaaaaaa1")
    assert watch.head(tmp_path) == "aaaaaaaaaa"
    commit(tmp_path, "bbbbbbbbbb2")
    # What only shows the commit does not read again; what records it does
    assert watch.head(tmp_path) == "aaaaaaaaaa"
    assert watch.head(tmp_path, fresh=True) == "bbbbbbbbbb"
    commit(tmp_path, "cccccccccc3")
    done.clear()
    for _ in range(100):
        if watch.head(tmp_path) == "cccccccccc":
            break
        time.sleep(0.02)
    assert watch.head(tmp_path) == "cccccccccc"
    assert done.wait(2) and seen == ["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc"]
    monkeypatch.setattr(app_repo, "POLL_SECONDS", 0)  # lets the thread end


def test_a_branch_name_and_packed_refs_are_followed(tmp_path):
    git = tmp_path / ".git"
    assert app_repo.read_head(tmp_path) == ""
    git.mkdir()
    (git / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
    assert app_repo.read_head(tmp_path) == ""
    (git / "packed-refs").write_text("# pack-refs\n1111111111aaaa refs/heads/main\n", encoding="utf-8")
    assert app_repo.read_head(tmp_path) == "1111111111"
    (git / "refs" / "heads").mkdir(parents=True)
    (git / "refs" / "heads" / "main").write_text("2222222222bbbb\n", encoding="utf-8")
    assert app_repo.read_head(tmp_path) == "2222222222"


def test_file_ids_are_read_ahead_and_once(tmp_path, monkeypatch):
    for name in ("a.rs", "b.rs"):
        (tmp_path / name).write_text(name, encoding="utf-8")
    assert freshness.warm(tmp_path, "aaaaaaaaaa", ["a.rs", "b.rs", "a.rs", "missing.rs", "../outside.rs"]) == 4
    reads = []
    monkeypatch.setattr(freshness, "_read_id", lambda repo, path: reads.append(path) or "")
    assert freshness.file_id(tmp_path, "aaaaaaaaaa", "a.rs") == freshness.blob_id(b"a.rs")
    assert freshness.file_id(tmp_path, "aaaaaaaaaa", "missing.rs") == ""
    assert reads == []
    # Another commit is read again
    freshness.file_id(tmp_path, "bbbbbbbbbb", "a.rs")
    assert reads == ["a.rs"]
