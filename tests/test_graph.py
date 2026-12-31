"""The graph of findings, files, crates, PRs and leads, and the walk through it."""

from typing import get_args

from app.graph import EDGE_COST
from app.schemas import RelationKind
from tests.test_workflow import link, new, sync

A = "crates/scx-make/src/sweep/ends.rs"
B = "crates/scx-make/src/sweep/rail.rs"
C = "crates/scx-num/src/hash.rs"


def world(c) -> dict:
    """Two findings that meet in one file, a third elsewhere, a fix, a PR of somebody else and a lead."""
    one = new(c, "Ends are swapped", tags=["bug"], files=[{"file_path": A, "start_line": 42, "end_line": 60}])
    two = new(
        c,
        "The same loop twice",
        tags=["clone"],
        files=[{"file_path": A, "start_line": 10, "end_line": 20, "symbol": "walk"}, {"file_path": B}],
    )
    far = new(c, "Hash is slow", tags=["perf"], files=[{"file_path": C}])
    assert (
        c.post(
            "/api/relations",
            json={"from_id": two["id"], "to_id": one["id"], "kind": "depends_on", "reason": "fix first"},
        ).status_code
        == 201
    )
    link(c, one["id"], 2560)
    link(c, two["id"], 2560, "waits_for")
    sync(
        c,
        {"number": 2560, "title": "Fix the ends", "files": [A]},
        {"number": 2600, "title": "Move the rails", "author": "somebody", "files": [B, "crates/scx-base/src/lib.rs"]},
        {"number": 2400, "state": "CLOSED", "files": [C]},
    )
    lead = c.post(
        "/api/leads", json={"title": "Looks alike", "files": [{"file_path": C, "start_line": 5, "end_line": 9}]}
    ).json()
    return {
        "one": f"F{one['id']}",
        "two": f"F{two['id']}",
        "far": f"F{far['id']}",
        "lead": f"L-{lead['id']}",
        "ids": (one["id"], two["id"], far["id"]),
    }


def edges(got) -> set[tuple[str, str, str]]:
    return {(e["source"], e["kind"], e["target"]) for e in got["edges"]}


def ids(got) -> set[str]:
    return {n["id"] for n in got["nodes"]}


def test_the_map_shows_findings_with_what_they_share(client):
    c, _, _ = client
    w = world(c)
    got = c.get("/api/graph").json()
    # The file two findings meet in is there, the files of one finding alone are not.
    assert ids(got) == {w["one"], w["two"], w["far"], "PR2560", f"file:{A}", "crate:scx-make", "crate:scx-num"}
    assert edges(got) >= {
        (w["two"], "depends_on", w["one"]),
        (w["one"], "touches", f"file:{A}"),
        (w["two"], "touches", f"file:{A}"),
        ("PR2560", "fixes", w["one"]),
        (w["two"], "waits_for", "PR2560"),
        ("PR2560", "changes", f"file:{A}"),
        (f"file:{A}", "in_crate", "crate:scx-make"),
        (w["one"], "in_crate", "crate:scx-make"),
    }
    assert got["counts"] == {"finding": 3, "pr": 1, "file": 1, "crate": 2} and not got["truncated"]
    # A file is in its crate once, however many findings and PRs name it
    assert len(got["edges"]) == len(edges(got)) == 10
    [e] = [e for e in got["edges"] if e["source"] == w["two"] and e["kind"] == "touches"]
    assert e["note"] == "10-20 walk"

    assert f"file:{C}" in ids(c.get("/api/graph", params={"files": "all"}).json())
    assert not [n for n in c.get("/api/graph", params={"files": "none"}).json()["nodes"] if n["type"] == "file"]
    # An open PR of somebody else on a file of a finding is a clash; a closed one is not.
    clash = c.get("/api/graph", params={"clashes": True}).json()
    assert {"PR2600", f"file:{B}"} <= ids(clash) and "PR2400" not in ids(clash)
    assert ("PR2600", "changes", f"file:{B}") in edges(clash)


def test_the_map_takes_filters(client):
    c, _, _ = client
    w = world(c)
    one, _, far = w["ids"]
    assert (
        c.patch(f"/api/findings/{far}", json={"status": "wontfix", "status_reason": "fast enough"}).status_code == 200
    )
    assert w["far"] not in ids(c.get("/api/graph").json())
    assert w["far"] in ids(c.get("/api/graph", params={"status": "all"}).json())
    assert ids(c.get("/api/graph", params={"status": "wontfix", "types": "finding"}).json()) == {w["far"]}
    assert ids(c.get("/api/graph", params={"tag": "bug,perf", "types": "finding"}).json()) == {w["one"]}
    assert ids(c.get("/api/graph", params={"crate": "scx-make", "types": "finding,crate"}).json()) == {
        w["one"],
        w["two"],
        "crate:scx-make",
    }
    assert c.get("/api/graph", params={"types": "finding,galaxy"}).status_code == 422
    cut = c.get("/api/graph", params={"limit": 1}).json()
    assert cut["truncated"] and len(cut["nodes"]) == 1
    assert edges(c.get("/api/graph", params={"kinds": "depends_on"}).json()) == {(w["two"], "depends_on", w["one"])}


def test_a_node_names_its_neighbours(client):
    c, _, _ = client
    w = world(c)
    got = c.get("/api/graph/node", params={"id": w["one"]}).json()
    assert (got["node"]["title"], got["node"]["status"], got["node"]["type"]) == ("Ends are swapped", "open", "finding")
    assert {(n["kind"], n["direction"], n["node"]["id"]) for n in got["neighbours"]} == {
        ("depends_on", "in", w["two"]),
        ("touches", "out", f"file:{A}"),
        ("fixes", "in", "PR2560"),
        ("in_crate", "out", "crate:scx-make"),
    }
    assert got["counts"] == {"depends_on": 1, "touches": 1, "fixes": 1, "in_crate": 1}
    [touch] = [n for n in got["neighbours"] if n["kind"] == "touches"]
    assert touch["note"] == "42-60"

    # A path with slashes is a node id like any other, and so are the other ways to name one.
    file = c.get("/api/graph/node", params={"id": f"file:{A}"}).json()
    assert {n["node"]["id"] for n in file["neighbours"]} == {w["one"], w["two"], "PR2560", "crate:scx-make"}
    for name, want in [
        (A, f"file:{A}"),
        (A.replace("/", "\\"), f"file:{A}"),
        (str(w["ids"][0]), w["one"]),
        ("#2560", "PR2560"),
        ("pr2560", "PR2560"),
        ("scx-make", "crate:scx-make"),
        (w["lead"].replace("-", ""), w["lead"]),
    ]:
        assert c.get("/api/graph/node", params={"id": name}).json()["node"]["id"] == want, name
    missing = c.get("/api/graph/node", params={"id": "F999"})
    assert missing.status_code == 404 and "file:crates/x/src/a.rs" in missing.json()["detail"]


def test_around_a_node(client):
    c, _, _ = client
    w = world(c)
    near = c.get("/api/graph", params={"center": w["far"]}).json()
    assert ids(near) == {w["far"], f"file:{C}", "crate:scx-num"} and near["center"] == w["far"]
    assert {n["id"]: n["distance"] for n in near["nodes"]}[f"file:{C}"] == 1
    # Two steps reach the lead on the same file, but not through the crate to everything else in it.
    wide = c.get("/api/graph", params={"center": w["far"], "depth": 2}).json()
    assert ids(wide) == {w["far"], f"file:{C}", "crate:scx-num", w["lead"]}
    assert ids(c.get("/api/graph", params={"center": w["far"], "depth": 2, "types": "finding,file"}).json()) == {
        w["far"],
        f"file:{C}",
    }
    # From a crate the walk does go on.
    assert {w["one"], w["two"], f"file:{A}", f"file:{B}"} <= ids(
        c.get("/api/graph", params={"center": "crate:scx-make"}).json()
    )
    assert c.get("/api/graph", params={"center": w["one"], "depth": 3, "limit": 2}).json()["truncated"]


def test_leads_join_the_map_when_they_are_kept(client):
    c, _, _ = client
    w = world(c)
    number = int(w["lead"][2:])
    assert w["lead"] in ids(c.get("/api/graph", params={"types": "finding,file,lead", "files": "all"}).json())
    folded = c.post(f"/api/leads/{number}/fold/{w['ids'][2]}").json()
    assert folded["id"] == w["ids"][2]
    got = c.get("/api/graph/node", params={"id": w["lead"]}).json()
    assert ("folded_into", "out", w["far"]) in {(n["kind"], n["direction"], n["node"]["id"]) for n in got["neighbours"]}
    # A dismissed lead is not on the map, but can still be asked for.
    other = c.post("/api/leads", json={"title": "Noise", "files": [{"file_path": B}]}).json()
    assert c.post(f"/api/leads/{other['id']}/dismiss", json={"reason": "alike by chance"}).status_code == 200
    assert f"L-{other['id']}" not in ids(
        c.get("/api/graph", params={"types": "finding,file,lead", "files": "all"}).json()
    )
    alone = c.get("/api/graph/node", params={"id": f"L-{other['id']}"}).json()
    assert alone["node"]["status"] == "dismissed" and [n["node"]["id"] for n in alone["neighbours"]] == [f"file:{B}"]


def test_the_way_between_two_nodes(client):
    c, _, _ = client
    w = world(c)
    got = c.get("/api/graph/path", params={"from": w["two"], "to": "PR2600"}).json()
    assert got["found"] and got["length"] == 2
    assert got["steps"] == [f"{w['two']} -touches-> file:{B}", f"file:{B} <-changes- PR2600"]
    assert [n["id"] for n in got["nodes"]] == [w["two"], f"file:{B}", "PR2600"]
    # Two findings of different crates meet nowhere, unless the way may lead through... nothing here.
    none = c.get("/api/graph/path", params={"from": w["one"], "to": w["far"]}).json()
    assert not none["found"] and none["steps"] == []
    # A crate is no way from one finding to another, but it can be where the way ends.
    assert c.get("/api/graph/path", params={"from": w["one"], "to": "crate:scx-make"}).json()["length"] == 1
    same = new(c, "Also in scx-num", files=[{"file_path": "crates/scx-num/src/other.rs"}])
    assert not c.get("/api/graph/path", params={"from": w["far"], "to": f"F{same['id']}"}).json()["found"]
    through = c.get(
        "/api/graph/path", params={"from": w["far"], "to": f"F{same['id']}", "through": "finding,file,crate"}
    ).json()
    assert through["length"] == 2 and through["nodes"][1]["id"] == "crate:scx-num"


def relate(c, *pairs, kind="related"):
    for a, b in pairs:
        body = {"from_id": a, "to_id": b, "kind": kind}
        assert c.post("/api/relations", json=body).status_code == 201


def way(c, a, b, **q) -> tuple[list[str], int | None, int | None]:
    """The nodes from one finding to another, the number of steps and the cost."""
    got = c.get("/api/graph/path", params={"from": f"F{a}", "to": f"F{b}", **q}).json()
    assert got["found"] == bool(got["nodes"]) and len(got["edges"]) == len(got["steps"]) == (got["length"] or 0)
    return [n["id"] for n in got["nodes"]], got["length"], got["cost"]


def test_a_way_over_relations_comes_before_a_foreign_pull_request(client):
    c, _, _ = client
    one, *between = (new(c, f"Finding {i}", files=[{"file_path": A}] if not i else [])["id"] for i in range(5))
    two = new(c, "The other end", files=[{"file_path": B}])["id"]
    after = new(c, "Behind it")["id"]
    sync(c, {"number": 2600, "title": "Move everything", "author": "somebody", "files": [A, B]})
    foreign = [f"F{one}", f"file:{A}", "PR2600", f"file:{B}", f"F{two}"]
    assert way(c, one, two) == (foreign, 4, 12)

    chain = [one, *between, two]
    relate(c, *zip(chain, chain[1:], strict=False), (after, two))
    assert way(c, one, two) == ([f"F{n}" for n in chain], 5, 5)
    # Too long: the dearer way is left, also for what lies behind a node that the cheap one reaches first
    assert way(c, one, two, max_steps=4) == (foreign, 4, 12)
    assert way(c, one, after) == ([f"F{n}" for n in (*chain, after)], 6, 6)
    assert way(c, one, after, max_steps=5) == ([*foreign, f"F{after}"], 5, 13)
    assert way(c, one, two, max_steps=3) == way(c, one, after, max_steps=4) == ([], None, None)
    assert way(c, one, one) == ([f"F{one}"], 0, 0)


def test_of_ways_that_cost_the_same_the_shorter_one_and_always_the_same(client):
    c, _, _ = client
    a, b, m1, m2, m3 = (new(c, f"Finding {i}", files=[{"file_path": A}] if i < 2 else [])["id"] for i in range(5))
    relate(c, (a, m1), (m1, m2), (m2, m3), (m3, b))
    assert way(c, a, b) == ([f"F{a}", f"file:{A}", f"F{b}"], 2, 4)
    # Two ways alike: not the one that was entered first, but the first by name
    x, y, low, high = (new(c, f"Other {i}")["id"] for i in range(4))
    relate(c, (x, high), (high, y), (x, low), (low, y))
    assert way(c, x, y) == way(c, x, y) == ([f"F{x}", f"F{low}", f"F{y}"], 2, 2)


def test_every_kind_of_edge_has_a_cost(client):
    c, _, _ = client
    w = world(c)
    assert c.post(f"/api/leads/{w['lead'][2:]}/promote", json={}).status_code == 200
    got = c.get("/api/graph", params={"status": "all", "types": "finding,file,crate,pr,lead", "files": "all"}).json()
    # What the module says it makes, and what it made here
    others = {"part_of", "touches", "in_crate", "fixes", "waits_for", "related_pr", "changes", "promoted_to", "led_to"}
    assert set(EDGE_COST) == others | set(get_args(RelationKind))
    assert {e["kind"] for e in got["edges"]} <= set(EDGE_COST)


def test_search_finds_a_node_to_start_from(client):
    c, _, _ = client
    w = world(c)
    found = [n["id"] for n in c.get("/api/graph/search", params={"q": "ends"}).json()]
    assert found == [w["one"], f"file:{A}", "PR2560"]  # findings first
    assert [n["id"] for n in c.get("/api/graph/search", params={"q": "2560"}).json()] == ["PR2560"]
    assert [n["id"] for n in c.get("/api/graph/search", params={"q": "ends", "types": "finding"}).json()] == [w["one"]]
    assert c.get("/api/graph/search", params={"q": "nothing like it"}).json() == []


def test_bundles_are_edges(client):
    c, _, _ = client
    parent, child = new(c, "One PR for both"), new(c, "A part")
    assert c.post(f"/api/findings/{parent['id']}/bundle", json={"child_ids": [child["id"]]}).status_code == 200
    got = c.get("/api/graph", params={"types": "finding"}).json()
    assert (f"F{child['id']}", "part_of", f"F{parent['id']}") in edges(got)
