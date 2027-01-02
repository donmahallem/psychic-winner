"""The code index: loading the files of the tool, finding symbols, and the two-sided tree."""

import json
from pathlib import Path
import shutil

import pytest
from sqlalchemy import event, func, select

from app import code, kept, main as app_main

FIXTURE = Path(__file__).parent / "fixtures" / "code-index"
META = json.loads((FIXTURE / "meta.json").read_text(encoding="utf-8"))
# `load` gives the fixture the commit of the other small indexes, so that each takes the place of the last
ABOUT = {"commit": "c" * 40, "built_at": META["built_at"]}
LIB = "crates/scx-a/src/lib.rs"
NO_CUT = {"more": 0, "why": ""}
BUILT_AT = "2026-12-31T10:00:00Z"


def write_similar(folder: Path, pairs: list[list], **meta) -> None:
    """The two files for these pairs of similar symbols."""
    about = {
        "format": 1,
        "commit": "c" * 40,
        "built_at": BUILT_AT,
        "made_at": "2026-12-31T11:00:00Z",
        "thresholds": {"semantic": 0.8, "token": 0.5},
        "reports": [{"kind": "token", "path": "/x.json", "detected_at": "2026-12-31T10:50:37.260Z", "left out": 7}],
        "counts": {"pairs": len(pairs)},
    }
    (folder / "similar.json").write_text(json.dumps(about | meta), encoding="utf-8")
    (folder / "similar.jsonl").write_text("".join(json.dumps(x) + "\n" for x in pairs), encoding="utf-8")


def write_index(
    folder: Path,
    symbols: list[dict],
    edges: list[list],
    paths: tuple[str, ...] = (LIB,),
    similar: list[list] | None = None,
    similar_meta: dict | None = None,
    **meta,
) -> None:
    """The four files for these symbols (an `id`, and whatever is not as usual) and relations, and with
    `similar` the two for the pairs. Each file belongs to the crate that its path names, and has 99
    lines."""
    folder.mkdir(parents=True, exist_ok=True)
    rows = []
    for n, s in enumerate(symbols):
        row = {"n": n, "kind": "fn", "name": s["id"].rsplit("::", 1)[-1], "crate": s["id"].split("::")[0]}
        if not s.get("external"):
            row |= {"file": 0, "line": n + 1, "start": n + 1, "end": n + 1, "hash": "0" * 16}
        rows.append(row | s)
    outside = sum(bool(s.get("external")) for s in symbols)
    counts = {"files": len(paths), "symbols": len(rows) - outside, "external_symbols": outside, "edges": len(edges)}
    about = {"format": 1, "commit": "c" * 40, "built_at": BUILT_AT, "counts": counts}
    files = {
        "meta.json": [about | meta],
        "files.jsonl": [{"path": p, "crate": p.split("/")[1], "blob": "b" * 40, "lines": 99} for p in paths],
        "symbols.jsonl": rows,
        "edges.jsonl": edges,
    }
    for name, lines in files.items():
        (folder / name).write_text("".join(json.dumps(x) + "\n" for x in lines), encoding="utf-8")
    if similar is not None:
        write_similar(folder, similar, **(similar_meta or {}))


def write_metrics(folder: Path, rows: list[list], **meta) -> None:
    """The two files for these scores of functions."""
    about = {
        "format": 1,
        "commit": "c" * 40,
        "built_at": BUILT_AT,
        "made_at": "2026-12-31T11:30:00Z",
        "tool": "rust-code-analysis",
        "counts": {"symbols": len(rows), "functions": 4},
    }
    (folder / "metrics.json").write_text(json.dumps(about | meta), encoding="utf-8")
    (folder / "metrics.jsonl").write_text("".join(json.dumps(x) + "\n" for x in rows), encoding="utf-8")


@pytest.fixture()
def index(client, monkeypatch):
    """Loads the fixture, or an index of these symbols and relations, without a thread."""
    c, _, tmp_path = client
    monkeypatch.setattr(code, "_start", lambda run: run())
    folder = tmp_path / "reports" / "code-index"

    def load(symbols: list[dict] | None = None, edges: list[list] | None = None, **meta) -> dict:
        shutil.rmtree(folder, ignore_errors=True)
        if symbols is None:
            shutil.copytree(FIXTURE, folder)
            (folder / "meta.json").write_text(json.dumps(META | ABOUT), encoding="utf-8")
        else:
            write_index(folder, symbols, edges or [], **meta)
        r = c.post("/api/code/index", json={"dir": "code-index"})
        assert r.status_code == 202, r.text
        return c.get("/api/code/index").json()

    return c, load


def rows_by_index(table) -> dict[int, int]:
    with app_main.engine.connect() as conn:
        found = conn.execute(select(table.c.index_id, func.count()).group_by(table.c.index_id))
        return {index_id: count for index_id, count in found}


NOTHING = {"current": None, "loading": None, "failed": None, "indexes": []}


def tree(c, id, **q) -> dict:
    r = c.get("/api/code/tree", params={"id": id, **q})
    assert r.status_code == 200, r.text
    return r.json()


def short(nodes: list[dict]) -> list[tuple]:
    return [(x["name"], x["depth"], x["via"], x["more"], x["why"]) for x in nodes]


# ─────────────────────────── loading ───────────────────────────


def test_the_files_become_the_current_index(client, index):
    c, load = index
    assert c.get("/api/code/index").json() == NOTHING
    asked = ("symbols", "symbol?id=alpha", "tree?id=alpha", "crates", "files", "outline?file=lib.rs", "similar")
    for address in (*asked, "diff", "diff/symbols", "diff/symbol?id=alpha"):
        r = c.get(f"/api/code/{address}")
        assert r.status_code == 404 and "`python cli.py index-code`" in r.json()["detail"], address
    state = load()
    assert state["current"].pop("loaded_at").endswith("Z")
    now = {
        "id": 1,
        **ABOUT,
        "commit_date": "",
        "commit_subject": "",
        "default": True,
        "tool": META["index"]["tool"],
        "counts": {"files": 1, "symbols": 9, "external_symbols": 1, "edges": 8},
        "similar": None,
        "similar_note": "",
        "metrics": None,
        "metrics_note": "",
    }
    [only] = state.pop("indexes")
    assert only.pop("loaded_at") and only == now
    assert state == {"current": now, "loading": None, "failed": None}
    sizes = {t.name: rows_by_index(t) for t in (code.FILE, code.SYMBOL, code.EDGE)}
    assert sizes == {"code_files": {1: 1}, "code_symbols": {1: 10}, "code_edges": {1: 8}}


def test_the_answer_to_a_load_comes_before_it_is_done(client, monkeypatch):
    c, _, tmp_path = client
    waiting = []
    monkeypatch.setattr(code, "_start", waiting.append)
    shutil.copytree(FIXTURE, tmp_path / "reports" / "code-index")
    # Without a body it is the usual folder
    row = c.post("/api/code/index").json()
    assert set(row) == {"id", "commit", "started_at", "read", "of"}
    assert row["read"] == {"files": 0, "symbols": 0, "edges": 0}
    assert row["of"] == {"files": 1, "symbols": 10, "edges": 8}
    assert c.get("/api/code/index").json() == NOTHING | {"loading": row}
    r = c.post("/api/code/index")
    assert r.status_code == 409 and isinstance(r.json()["detail"], str)

    # The files, then the symbols, then the relations
    for lines, read in ((1, (1, 0, 0)), (5, (1, 4, 0)), (13, (1, 10, 2)), (19, (1, 10, 8))):
        with app_main.engine.begin() as conn:
            conn.execute(code.INDEX.update().values(rows_read=lines))
        found = c.get("/api/code/index").json()["loading"]["read"]
        assert tuple(found.values()) == read
    waiting[0]()
    assert c.get("/api/code/index").json()["current"]["id"] == row["id"]
    assert c.post("/api/code/index").status_code == 202
    waiting[1]()


def test_a_second_load_replaces_the_first(client, index, monkeypatch):
    c, load = index
    # So small that every table takes several rounds, also where one symbol has many relations
    monkeypatch.setattr(code, "BATCH", 2)
    monkeypatch.setattr(code, "CLEAR", 1)
    assert load()["current"]["id"] == 1
    assert load([{"id": "scx-a::only"}])["current"]["id"] == 2
    for table in (code.FILE, code.SYMBOL, code.EDGE):
        assert set(rows_by_index(table)) <= {2}, table.name
    with app_main.engine.connect() as conn:
        states = conn.execute(select(code.INDEX.c.state, code.INDEX.c.cleared).order_by(code.INDEX.c.id)).all()
    assert [tuple(s) for s in states] == [("ready", False)]
    assert [s["name"] for s in c.get("/api/code/symbols").json()] == ["only"]


TWO = [{"id": "scx-a::one"}, {"id": "scx-a::two"}]
WRONG_COUNT = {"files": 1, "symbols": 3, "external_symbols": 0, "edges": 0}


@pytest.mark.parametrize(
    ("symbols", "edges", "meta", "why"),
    [
        (TWO, [[0, 2, "calls", 1, 1]], {}, "edges.jsonl, line 1: a relation of symbol 2, but symbols.jsonl has 2"),
        (TWO, [[0, 1, "likes", 1, 1]], {}, "unknown kind of relation 'likes'"),
        (TWO, [[0, 1, "calls"]], {}, "edges.jsonl, line 1"),
        (TWO, [[0, 1, "calls", 1, 1]] * 2, {}, "IntegrityError"),
        (TWO, [], {"counts": WRONG_COUNT}, "meta.json counts 3 symbols, the files have 2"),
        ([*TWO, {"id": "scx-a::one"}], [], {}, "IntegrityError"),
        ([{"id": "scx-a::one", "n": 5}], [], {}, "symbols.jsonl, line 1: symbol 5 stands where symbol 0 belongs"),
        ([{"id": "scx-a::one", "file": 7}], [], {}, "file 7, but files.jsonl has 1"),
        ([{"id": "scx-a::one", "kind": "thing"}], [], {}, "unknown kind of symbol 'thing'"),
        ([{"id": "scx-a::one", "origin": "moon"}], [], {}, "unknown origin 'moon'"),
        ([{"id": "scx-a::one", "origin": "std"}], [], {}, "`external` does not fit the origin 'std'"),
    ],
)
def test_a_load_that_fails_leaves_the_first_in_place(client, index, symbols, edges, meta, why):
    c, load = index
    load()
    state = load(symbols, edges, **meta)
    assert (state["current"]["id"], state["loading"]) == (1, None)
    failed = state["failed"]
    assert set(failed) == {"id", "commit", "started_at", "ended_at", "error"}
    assert failed["id"] == 2 and failed["ended_at"] >= failed["started_at"]
    assert why in failed["error"]
    for table in (code.FILE, code.SYMBOL, code.EDGE):
        assert set(rows_by_index(table)) == {1}, table.name
    assert tree(c, "alpha")["down"]
    # The next one works again, and an older failure is no news any more
    state = load(TWO)
    assert (state["current"]["id"], state["failed"]) == (3, None)


def test_what_is_refused_at_once(client, index):
    c, load = index
    _, _, tmp_path = client

    def post(folder):
        r = c.post("/api/code/index", json={"dir": folder})
        return r.status_code, r.json()["detail"]

    write_index(tmp_path / "elsewhere", TWO, [])
    (tmp_path / "reports").mkdir()
    for folder in ("../elsewhere", str(tmp_path / "elsewhere"), ".", "", "a\0b"):
        assert post(folder)[0] == 422, folder
    status, text = post("nothing-here")
    assert status == 404 and "meta.json, files.jsonl, symbols.jsonl, edges.jsonl" in text
    write_index(tmp_path / "reports" / "new", TWO, [], format=2)
    assert post("new") == (422, "meta.json has format 2, this tracker reads format 1")
    write_index(tmp_path / "reports" / "new", TWO, [], counts={"files": 1})
    assert post("new") == (422, "meta.json has no 'symbols'")
    assert c.get("/api/code/index").json() == NOTHING
    # None of these keeps the next one from starting
    assert load()["current"]["id"] == 1


def test_a_load_that_was_cut_off_is_given_up(client, index, monkeypatch):
    c, load = index
    load()
    meta = code.read_meta(FIXTURE)
    broken = code.begin(app_main.engine, "code-index", meta)
    code.stop_broken_loads(app_main.engine)
    state = c.get("/api/code/index").json()
    assert (state["failed"]["id"], state["current"]["id"], state["loading"]) == (broken, 1, None)
    assert state["failed"]["ended_at"] and "stopped" in state["failed"]["error"]

    # Another start of the tracker gave it up while it was still reading: it must not take over
    read = code._read

    def read_and_lose(eng, *rest):
        read(eng, *rest)
        code.stop_broken_loads(eng)

    monkeypatch.setattr(code, "_read", read_and_lose)
    late = code.begin(app_main.engine, "code-index", meta)
    assert code.load(app_main.engine, late, FIXTURE, meta) is False
    assert c.get("/api/code/index").json()["current"]["id"] == 1
    assert set(rows_by_index(code.SYMBOL)) == {1}


def test_a_load_leaves_what_is_kept_alone(client, index):
    c, load = index
    c.get("/api/graph")
    before = kept._changes
    load()
    assert kept._changes == before


# ─────────────────────────── symbols ───────────────────────────


def test_names_are_split_into_words():
    assert code.words_of("close_end") == ["close", "end"]
    assert code.words_of("BRepGraph") == ["b", "rep", "graph"]
    assert code.words_of("HTTPServer") == ["http", "server"]
    assert code.words_of("Vec3Of") == ["vec3", "of"]
    assert code.words_of("Point2D") == ["point2d"]
    assert code.words_of("MAX_SIDE") == ["max", "side"]
    assert code.words_of("_") == []


def test_search_by_the_beginnings_of_words(client, index):
    c, load = index
    load(
        [
            {"id": "alloc::close_end_of", "external": True, "in": 9},
            {"id": "scx-a::end_to_close", "in": 1},
            {"id": "scx-b::CloseEnding", "kind": "struct", "in": 5},
            {"id": "scx-a::close_end"},
            {"id": "scx-a::enclose", "in": 7},
        ]
    )

    def names(**q):
        r = c.get("/api/code/symbols", params=q)
        return [s["name"] for s in r.json()], int(r.headers["X-Total-Count"])

    assert names(q="close_end") == (["close_end", "CloseEnding", "end_to_close", "close_end_of"], 4)
    assert names(q="end clo") == (["CloseEnding", "end_to_close", "close_end", "close_end_of"], 4)
    assert names(q="closeEnd", external=False)[1] == 3
    assert names(q="close", external=True) == (["close_end_of"], 1)
    assert names(q="close", kind="struct,enum") == (["CloseEnding"], 1)
    assert names(q="close", crate="scx-b,alloc") == (["CloseEnding", "close_end_of"], 2)
    assert names(q="close", limit=2, offset=1) == (["end_to_close", "close_end"], 4)
    assert names(q="lose") == names(q="::") == ([], 0)
    assert names() == (["enclose", "CloseEnding", "end_to_close", "close_end", "close_end_of"], 5)


def found(c, q, **more) -> list[str]:
    """The ids that a search finds, and a check that the header counts them."""
    r = c.get("/api/code/symbols", params={"q": q, **more})
    assert r.status_code == 200 and int(r.headers["X-Total-Count"]) == len(r.json())
    return [s["id"] for s in r.json()]


def test_search_by_crate_by_a_pasted_id_and_by_words_of_the_path(client, index):
    c, load = index
    ids = {
        "point": "scx-num::vector3d::Point3",
        "new": "scx-num::vector3d::Point3<T>::new",
        "fmt": "scx-num::vector3d::<Point3 as Display>::fmt",
        "eq": "scx-num::vector3d::<Point3 as PartialEq>::eq",
        "other": "scx-numeric::point::vector",
        "user": "scx-blend::scx::num_point",
    }
    load(
        [
            {"id": ids["new"], "owner": "Point3<T>", "in": 5},
            {"id": ids["point"], "kind": "struct", "in": 9},
            {"id": ids["fmt"], "owner": "<Point3 as Display>"},
            {"id": ids["eq"], "owner": "<Point3 as PartialEq>", "external": True, "origin": "generated", "in": 99},
            {"id": ids["other"], "in": 50},
            {"id": ids["user"], "in": 20},
        ]
    )

    def names(q, **more):
        return [next(k for k, v in ids.items() if v == id) for id in found(c, q, **more)]

    # As it is written: from the start of the id, or after a `::`
    assert names("scx-num::") == names("SCX-Num::vector3d") == ["point", "new", "fmt", "eq"]
    assert names("scx-num") == ["other", "point", "new", "fmt", "eq"]
    assert names("scx-num", external=False, crate="scx-num") == ["point", "new", "fmt"]
    assert names("vector3d::point3") == ["point", "new"]
    assert names("::Point3") == ["point", "new"]
    assert names("num::vector3d") == names("ector3d::Point3") == []
    # A whole id comes first, whatever begins with it is used more often, also one with spaces
    assert names(ids["point"]) == ["point", "new"]
    assert names(ids["new"]) == ["new"]
    assert names(ids["fmt"]) == names("<Point3 as Display>::fmt") == ["fmt"]

    # Words, from anywhere in the id, in any order
    assert names("vector3d point3") == names("point3 vec") == ["point", "new", "fmt", "eq"]
    assert names("num fmt") == ["fmt"]
    assert names("display") == names("<Point3 as Display>") == ["fmt"]
    # Both ways in one question
    assert names("scx-num point3") == ["point", "new", "fmt", "eq"]
    assert names("scx-num::vector3d new") == ["new"]
    assert names("scx-num missing") == names("missing::x point3") == []


def test_what_the_name_alone_has_comes_first(client, index):
    c, load = index
    load(
        [
            {"id": "scx-a::ends::other", "in": 99},
            {"id": "scx-a::ends"},
            {"id": "scx-a::ends_of", "in": 3},
            {"id": "core::ends_at", "external": True, "in": 50},
            {"id": "core::ends", "external": True, "in": 60},
            {"id": "ends", "name": "root", "kind": "mod"},
        ]
    )
    # The id is it, the name is it (with a file first), the name has it, the path has it
    order = ["ends", "scx-a::ends", "core::ends", "scx-a::ends_of", "core::ends_at", "scx-a::ends::other"]
    assert found(c, "ends") == order
    # The name as it is written, large and small letters told apart
    assert found(c, "Ends")[0] == "scx-a::ends_of"
    pages = [c.get("/api/code/symbols", params={"q": "ends", "limit": 2, "offset": n}).json() for n in (0, 2, 4, 6)]
    assert [s["id"] for page in pages for s in page] == order


def test_no_sign_of_a_question_stands_for_others(client, index):
    c, load = index
    load([{"id": x} for x in ("scx-a::close_end", "scx-a::closeXend", "scx-ab::x", "scx-a::<A as B<'_>>::go")])
    assert found(c, "scx-a::close_e") == ["scx-a::close_end"]
    assert found(c, "scx-_") == found(c, "scx-%") == found(c, "scx-a::%end") == found(c, "scx-a::close*") == []
    assert found(c, "%") == found(c, "_") == found(c, "-") == found(c, "::") == []
    assert found(c, "scx-a::<A as B<'_>>") == ["scx-a::<A as B<'_>>::go"]
    # A bracket that nothing closes, as in a question that is still being typed
    assert found(c, "scx-a::<A as") == ["scx-a::<A as B<'_>>::go"]


def test_the_search_goes_with_the_index_in_use(client, index, monkeypatch):
    c, load = index
    load([{"id": "scx-a::one"}])
    assert found(c, "one") == ["scx-a::one"]
    load([{"id": "scx-a::two"}])
    assert (found(c, "one"), found(c, "two")) == ([], ["scx-a::two"])

    # A start of the tracker reads it in the background, if there is an index
    waiting = []
    monkeypatch.setattr(code, "_kept", code._Shelf())
    monkeypatch.setattr(code, "_start", waiting.append)
    code.prepare_soon(app_main.engine)
    waiting.pop()()
    assert [e.id for e in code._kept.held[True][1].entries] == ["scx-a::two"]
    with app_main.engine.begin() as conn:
        conn.execute(code.INDEX.update().values(state="old"))
    code.prepare_soon(app_main.engine)
    assert waiting == []


def test_where_a_symbol_comes_from_and_what_it_belongs_to(client, index):
    c, load = index
    load(
        [
            {"id": "scx-a::<Thing as Shape>::go", "owner": "<Thing as Shape>", "origin": "scx"},
            {"id": "scx-a::old_go"},
            {"id": "xtask::<Manifest as Default>::go", "external": True, "origin": "generated"},
            {"id": "alloc::Vec::go", "external": True, "origin": "std", "owner": "Vec"},
            {"id": "rand::go", "external": True, "origin": "crate"},
            {"id": "serde::go", "external": True},
        ],
        [[1, n, "calls", 1, 1] for n in (0, 2, 3, 4, 5)],
    )
    expected = [
        ("scx", False, "<Thing as Shape>"),
        ("scx", False, None),
        ("generated", True, None),
        ("std", True, "Vec"),
        ("crate", True, None),
        ("crate", True, None),
    ]

    def read(symbols):
        return [(s["origin"], s["external"], s.get("owner")) for s in sorted(symbols, key=lambda s: s["n"])]

    hits = c.get("/api/code/symbols", params={"q": "go"}).json()
    assert read(hits) == expected
    assert "owner" not in next(s for s in hits if s["n"] == 1)
    below = tree(c, "old_go")
    assert read([below["root"], *below["down"]]) == expected
    fits = c.get("/api/code/symbol", params={"id": "go"}).json()["detail"]["candidates"]
    assert read(fits) == [expected[0], *expected[2:]]
    assert read([c.get("/api/code/symbol", params={"id": "3"}).json()]) == [expected[3]]

    def by_origin(origin):
        r = c.get("/api/code/symbols", params={"q": "go", "origin": origin})
        assert int(r.headers["X-Total-Count"]) == len(r.json())
        return sorted(s["n"] for s in r.json())

    assert (by_origin("scx"), by_origin("std"), by_origin("crate, generated")) == ([0, 1], [3], [2, 4, 5])


def test_one_symbol(client, index):
    c, load = index
    load()
    heads = c.get("/api/code/symbols").headers
    assert {"commit": heads["X-Code-Commit"], "built_at": heads["X-Code-Built-At"]} == ABOUT
    beta = c.get("/api/code/symbol", params={"id": "scx-a::scx_a::beta"}).json()
    assert beta == {
        "index": ABOUT,
        "n": 1,
        "id": "scx-a::scx_a::beta",
        "kind": "fn",
        "name": "beta",
        "crate": "scx-a",
        "origin": "scx",
        "external": False,
        "path": LIB,
        "line": 8,
        "start": 8,
        "end": 10,
        "sig": "fn beta()",
        "doc": "",
        "in": 2,
        "out": 0,
        "similar": 0,
        "relations": {
            "in": {"calls": 2, "uses": 0, "implements": 0},
            "out": {"calls": 0, "uses": 0, "implements": 0},
        },
    }
    for id in ("1", "beta", "scx_a::beta", " beta "):
        assert c.get("/api/code/symbol", params={"id": id}).json() == beta, id
    push = c.get("/api/code/symbol", params={"id": "Vec::push"}).json()
    assert (push["external"], push["path"], push["line"], push["start"], push["end"]) == (True, None, None, None, None)
    alpha = c.get("/api/code/symbol", params={"id": "alpha"}).json()
    assert alpha["relations"]["out"] == {"calls": 2, "uses": 3, "implements": 0}


def test_a_name_that_fits_several_symbols(client, index):
    c, load = index
    load()

    def get(id, address="symbol"):
        r = c.get(f"/api/code/{address}", params={"id": id})
        return r.status_code, r.json()

    for address in ("symbol", "tree"):
        status, body = get("area", address)
        assert status == 409 and set(body["detail"]) == {"message", "candidates"}
        assert body["detail"]["message"].startswith("2 symbols fit 'area'.")
        assert [s["id"] for s in body["detail"]["candidates"]] == [
            "scx-a::scx_a::Shape::area",
            "scx-a::scx_a::<Thing as Shape>::area",
        ]
    assert get("Shape::area")[1]["n"] == 7
    assert get("<Thing as Shape>::area")[1]["n"] == 8
    # Only whole parts of a path count
    assert get("hape::area")[0] == get("nothing")[0] == get("77")[0] == get("BETA")[0] == 404

    # In the order of the search
    load([{"id": f"scx-a::m{i}::new", "in": i} for i in range(29)] + [{"id": "std::new", "external": True, "in": 99}])
    detail = get("new")[1]["detail"]
    assert detail["message"].startswith("30 symbols fit") and detail["message"].endswith("the first 20.")
    assert [s["in"] for s in detail["candidates"]] == list(range(28, 8, -1))
    # An id with something after the name, and one that no index column could hold
    long = "scx-a::" + "deep::" * 2000 + "end"
    load([{"id": "scx-a::dup"}, {"id": "scx-a::dup#2", "name": "dup"}, {"id": long}])
    assert get("dup")[0] == 409
    assert (get("scx-a::dup")[1]["n"], get("dup#2")[1]["n"], get(long)[1]["n"]) == (0, 1, 2)


# ─────────────────────────── crates, files, outline ───────────────────────────

PATHS = (
    "crates/scx-b/src/sweep/ends.rs",
    "crates/scx-a/src/lib.rs",
    "crates/scx-a/src/ends.rs",
    "crates/scx-c/src/lib.rs",
)
BROWSE = [
    {"id": "scx-b::sweep::ends::late", "file": 0, "start": 40, "end": 50},
    {"id": "scx-b::sweep::ends::Size", "kind": "struct", "file": 0, "start": 5, "end": 9, "in": 7},
    {"id": "scx-b::sweep::ends::Size::area", "owner": "Size", "file": 0, "start": 12, "end": 14},
    {"id": "scx-b::sweep::ends::A", "kind": "const", "file": 0, "start": 3, "end": 3},
    {"id": "scx-b::sweep::ends::B", "kind": "const", "file": 0, "start": 3, "end": 3},
    {"id": "scx-a::go", "file": 1},
    {"id": "scx-a::<X as Clone>::clone", "external": True, "origin": "generated"},
    {"id": "std::go", "external": True, "origin": "std"},
    {"id": "core::go", "external": True, "origin": "std"},
    {"id": "core::come", "external": True, "origin": "std"},
    {"id": "syn::go", "external": True, "origin": "crate"},
]


def test_crates(client, index):
    c, load = index
    load(BROWSE, paths=PATHS)
    r = c.get("/api/code/crates")
    with_files = [
        {"crate": "scx-a", "files": 2, "lines": 198, "symbols": 1, "kinds": {"fn": 1}},
        {"crate": "scx-b", "files": 1, "lines": 99, "symbols": 5, "kinds": {"const": 2, "fn": 2, "struct": 1}},
        {"crate": "scx-c", "files": 1, "lines": 99, "symbols": 0, "kinds": {}},
    ]
    assert r.json() == with_files
    heads = [r.headers[h] for h in ("X-Total-Count", "X-Code-Commit", "X-Code-Built-At")]
    assert heads == ["3", "c" * 40, "2026-12-31T10:00:00Z"]
    assert list(r.json()[1]["kinds"]) == ["const", "fn", "struct"]
    r = c.get("/api/code/crates", params={"external": 1})
    outside = [("core", "std", 2), ("std", "std", 1), ("syn", "crate", 1)]
    assert r.json() == with_files + [
        {"crate": crate, "origin": origin, "files": 0, "lines": 0, "symbols": n, "kinds": {}}
        for crate, origin, n in outside
    ]
    assert r.headers["X-Total-Count"] == "6"


def test_files(client, index):
    c, load = index
    load(BROWSE, paths=PATHS)

    def files(**q):
        r = c.get("/api/code/files", params=q)
        assert r.headers["X-Code-Commit"] == "c" * 40 and r.headers["X-Code-Built-At"]
        return [(f["path"], f["symbols"]) for f in r.json()], int(r.headers["X-Total-Count"])

    every = [(PATHS[2], 0), (PATHS[1], 1), (PATHS[0], 5), (PATHS[3], 0)]
    assert files() == (every, 4)
    assert files(crate="scx-a") == (every[:2], 2)
    assert files(crate="scx-c, scx-b") == (every[2:], 2)
    assert files(limit=2, offset=1) == (every[1:3], 4)
    assert files(crate="scx") == ([], 0)
    assert c.get("/api/code/files", params={"limit": 501}).status_code == 422
    first = c.get("/api/code/files", params={"crate": "scx-b"}).json()
    assert first == [{"path": PATHS[0], "crate": "scx-b", "lines": 99, "symbols": 5}]


def test_the_outline_of_a_file(client, index):
    c, load = index
    load(BROWSE, paths=PATHS)

    def get(file):
        r = c.get("/api/code/outline", params={"file": file})
        return r.status_code, r.json()

    status, body = get(PATHS[0])
    assert (status, set(body)) == (200, {"index", "file", "symbols"})
    assert body["index"] == {"commit": "c" * 40, "built_at": "2026-12-31T10:00:00Z"}
    assert body["file"] == {"path": PATHS[0], "crate": "scx-b", "lines": 99, "symbols": 5}
    # In the order of the file, and of two on one line the one that the index has first
    assert [s["name"] for s in body["symbols"]] == ["A", "B", "Size", "area", "late"]
    size = c.get("/api/code/symbol", params={"id": "Size"}).json()
    assert body["symbols"][2] == {k: v for k, v in size.items() if k not in ("index", "relations")}

    # The end of the path will do if it fits one file, also as Windows writes it
    for end in ("sweep/ends.rs", "/sweep/ends.rs", "crates\\scx-b\\src\\sweep\\ends.rs", " src/sweep/ends.rs "):
        assert get(end) == (200, body), end
    assert get("scx-c/src/lib.rs")[1]["symbols"] == []
    for wrong in ("weep/ends.rs", "ends", "nothing.rs", "/", "%.rs"):
        status, answer = get(wrong)
        assert status == 404 and isinstance(answer["detail"], str), wrong

    status, answer = get("ends.rs")
    assert status == 409 and set(answer["detail"]) == {"message", "candidates"}
    assert answer["detail"]["message"].startswith("2 files fit 'ends.rs'.")
    assert answer["detail"]["candidates"] == [
        {"path": PATHS[2], "crate": "scx-a", "lines": 99, "symbols": 0},
        {"path": PATHS[0], "crate": "scx-b", "lines": 99, "symbols": 5},
    ]


def test_an_outline_is_never_cut_and_candidates_are(client, index):
    c, load = index
    paths = tuple(f"crates/scx-a/src/m{i:02d}/mod.rs" for i in range(25))
    load([{"id": f"scx-a::f{i}"} for i in range(1300)], paths=paths)
    body = c.get("/api/code/outline", params={"file": "m00/mod.rs"}).json()
    assert [s["n"] for s in body["symbols"]] == list(range(1300))
    detail = c.get("/api/code/outline", params={"file": "mod.rs"}).json()["detail"]
    assert detail["message"].startswith("25 files fit") and detail["message"].endswith("the first 20.")
    assert [f["path"] for f in detail["candidates"]] == list(paths[:20])


# ─────────────────────────── scores of functions ───────────────────────────

# The number, cognitive, cyclomatic, ploc, mi
SHAPE_SCORES = [[0, 31, 9, 40, 50.5], [1, 4, 12, 90, -12.3], [3, 31, 2, 5, 120]]
AREA_SCORES = {"cognitive": 31, "cyclomatic": 9, "ploc": 40, "mi": 50.5}


def test_scores_are_loaded_into_the_index_they_belong_to(client, index, tmp_path):
    c, load = index
    folder = tmp_path / "reports" / "code-index"
    now = load(SHAPES, SHAPE_CALLS)["current"]
    assert (now["metrics"], now["metrics_note"]) == (None, "")
    assert all("metrics" not in s for s in c.get("/api/code/symbols").json())
    r = c.post("/api/code/metrics")
    assert r.status_code == 404 and "run_scores.ps1" in r.json()["detail"]

    write_metrics(folder, SHAPE_SCORES)
    r = c.post("/api/code/metrics")
    about = r.json()
    assert (r.status_code, r.headers["X-Code-Commit"], r.headers["X-Total-Count"]) == (200, "c" * 40, "3")
    assert c.get("/api/code/index").json()["current"]["metrics"] == about
    assert about.pop("loaded_at").endswith("Z")
    assert about == {
        "symbols": 3,
        "functions": 4,
        "tool": "rust-code-analysis",
        "made_at": "2026-12-31T11:30:00Z",
    }
    # In the place of those before
    write_metrics(folder, SHAPE_SCORES[:1])
    assert c.post("/api/code/metrics").json()["symbols"] == 1 and rows_by_index(code.METRICS) == {1: 1}

    write_metrics(folder, SHAPE_SCORES, built_at="2026-01-01T00:00:00Z")
    r = c.post("/api/code/metrics")
    assert r.status_code == 409 and "The scores in the folder belong to the extraction of 2026-01" in r.json()["detail"]
    assert c.post("/api/code/metrics", params={"commit": "dead"}).status_code == 404
    assert c.post("/api/code/metrics", json={"dir": "../out"}).status_code == 422


def test_scores_beside_an_index_come_with_it_and_go_with_it(client, index, tmp_path):
    c, load = index
    folder = tmp_path / "reports" / "code-index"
    load(SHAPES)
    write_metrics(folder, SHAPE_SCORES)
    now = c.post("/api/code/index", json={"dir": "code-index"}) and c.get("/api/code/index").json()["current"]
    assert (now["id"], now["metrics"]["symbols"], now["metrics_note"]) == (2, 3, "")
    assert rows_by_index(code.METRICS) == {2: 3}
    # Those of another extraction: the index is there without them, and says why
    write_metrics(folder, SHAPE_SCORES, built_at="2026-01-01T00:00:00Z")
    c.post("/api/code/index", json={"dir": "code-index"})
    now = c.get("/api/code/index").json()["current"]
    assert (now["id"], now["metrics"], rows_by_index(code.METRICS)) == (3, None, {})
    assert now["metrics_note"].endswith("Run code-index\\run_scores.ps1.")


@pytest.mark.parametrize(
    "rows, meta, why",
    [
        ([[9, 1, 1, 1, 1]], {}, "metrics.jsonl, line 1: symbol 9 is not in the index"),
        ([[4, 1, 1, 1, 1]], {}, "metrics.jsonl, line 1: symbol 4 has no file"),
        ([[0, 1, 1, 1, 1], [0, 1, 1, 1, 1]], {}, "metrics.jsonl, line 2: symbol 0 has a line already"),
        ([[0, -1, 1, 1, 1]], {}, "metrics.jsonl, line 1: -1 is not a number from 0 on"),
        ([[0, 1, 1, 1, "x"]], {}, "metrics.jsonl, line 1: 'x' is not a number"),
        ([[0, 1, 1, 1, float("nan")]], {}, "metrics.jsonl, line 1: nan is not a number"),
        ([[0, 1, 1, 1]], {}, "metrics.jsonl, line 1: "),
        ([[0, 1, 1, 1, 1]], {"counts": {"symbols": 2}}, "metrics.json counts 2 symbols, metrics.jsonl has 1 lines"),
    ],
)
def test_wrong_scores_change_nothing(client, index, tmp_path, rows, meta, why):
    c, load = index
    load(SHAPES)
    folder = tmp_path / "reports" / "code-index"
    write_metrics(folder, SHAPE_SCORES)
    before = c.post("/api/code/metrics").json()
    write_metrics(folder, rows, **meta)
    r = c.post("/api/code/metrics")
    assert r.status_code == 422 and why in r.json()["detail"]
    assert c.get("/api/code/index").json()["current"]["metrics"] == before
    assert rows_by_index(code.METRICS) == {1: 3}


def test_every_symbol_has_its_scores_and_can_be_sorted_by_them(client, index, tmp_path):
    c, load = index
    load(SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)
    assert found(c, "", sort="mi") == []
    write_metrics(tmp_path / "reports" / "code-index", SHAPE_SCORES)
    c.post("/api/code/metrics")

    def scored(symbols):
        return {s["n"]: s.get("metrics", {}).get("cognitive") for s in symbols}

    everywhere = {0: 31, 1: 4, 2: None, 3: 31, 4: None}
    assert scored(c.get("/api/code/symbols").json()) == everywhere
    assert c.get("/api/code/symbol", params={"id": "0"}).json()["metrics"] == AREA_SCORES
    outline = c.get("/api/code/outline", params={"file": LIB}).json()["symbols"]
    assert scored(outline) == {n: everywhere[n] for n in range(4)}
    around = tree(c, "scx-a::area")
    assert around["root"]["metrics"] == AREA_SCORES and scored(around["up"]) == {3: 31}
    assert scored(around["similar"]) == {1: 4, 2: None}

    area, size, alone = "scx-a::area", "scx-a::size", "scx-b::alone"
    # The worst first, and of equal ones the more referred to; those without scores are left out
    assert found(c, "", sort="cognitive") == [area, alone, size]
    assert found(c, "", sort="cyclomatic") == [size, area, alone]
    assert found(c, "", sort="ploc") == [size, area, alone]
    assert found(c, "", sort="mi") == [size, area, alone]
    assert found(c, "area", sort="mi") == [area]
    assert found(c, "", sort="mi", crate="scx-b") == [alone]
    r = c.get("/api/code/symbols", params={"sort": "ploc", "limit": 1, "offset": 1})
    assert (r.headers["X-Total-Count"], [s["id"] for s in r.json()]) == ("3", [area])
    assert c.get("/api/code/symbols", params={"sort": "name"}).status_code == 422

    # New scores count at once
    write_metrics(tmp_path / "reports" / "code-index", [[1, 99, 1, 1, 1]])
    c.post("/api/code/metrics")
    assert found(c, "", sort="cognitive") == [size]


# ─────────────────────────── similar symbols ───────────────────────────

SHAPES = [
    {"id": "scx-a::area"},
    {"id": "scx-a::size"},
    {"id": "scx-b::area"},
    {"id": "scx-b::alone"},
    {"id": "std::go", "external": True, "origin": "std"},
]
SHAPE_CALLS = [[3, 0, "calls", 1, 1], [0, 4, "calls", 1, 1]]
# Both scans found the first pair
SHAPE_PAIRS = [
    [0, 1, "semantic", 0.9, 10, 0.4],
    [0, 1, "token", 0.7, 8, 0.5],
    [0, 2, "semantic", 0.85, 30, 0.95],
    [1, 2, "token", 1.0, 12, 1],
]


def pairs_of(c, **q) -> list[tuple[int, int]]:
    """The pairs that a question finds, and a check that the header counts them."""
    r = c.get("/api/code/similar", params=q)
    assert r.status_code == 200 and int(r.headers["X-Total-Count"]) == len(r.json()), r.text
    return [(p["a"]["n"], p["b"]["n"]) for p in r.json()]


def test_the_pairs_come_and_go_with_their_index(client, index):
    c, load = index
    now = load(SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)["current"]
    assert now["similar_note"] == "" and now["similar"].pop("loaded_at").endswith("Z")
    assert now["similar"] == {
        "pairs": 3,
        "symbols": 3,
        "by_kind": {"semantic": 2, "token": 2},
        "thresholds": {"semantic": 0.8, "token": 0.5},
        "reports": [{"kind": "token", "detected_at": "2026-12-31T10:50:37.260Z"}],
        "made_at": "2026-12-31T11:00:00Z",
    }
    assert rows_by_index(code.SIMILAR) == {1: 4}

    now = load(SHAPES, similar=SHAPE_PAIRS[:1])["current"]
    assert (now["id"], now["similar"]["pairs"], rows_by_index(code.SIMILAR)) == (2, 1, {2: 1})
    now = load(SHAPES)["current"]
    assert (now["similar"], now["similar_note"], rows_by_index(code.SIMILAR)) == (None, "", {})
    assert pairs_of(c) == []


def test_pairs_of_another_extraction_are_not_read(client, index):
    c, load = index
    _, _, tmp_path = client
    other = {"built_at": "2026-12-30T09:10:00Z"}
    now = load(SHAPES, similar=SHAPE_PAIRS, similar_meta=other)["current"]
    assert now["similar"] is None and rows_by_index(code.SIMILAR) == {}
    assert now["similar_note"] == (
        "The pairs in the folder belong to the extraction of 2026-12-30T09:10:00Z, "
        "the index is that of 2026-12-31T10:00:00Z. Run code-index\\run_similar.ps1."
    )
    r = c.post("/api/code/similar")
    assert r.status_code == 409
    for part in (other["built_at"], BUILT_AT, "code-index\\run_index.ps1"):
        assert part in r.json()["detail"]
    # The right ones take the note away
    write_similar(tmp_path / "reports" / "code-index", SHAPE_PAIRS)
    assert c.post("/api/code/similar").json()["pairs"] == 3
    assert c.get("/api/code/index").json()["current"]["similar_note"] == ""


GOOD = SHAPE_PAIRS[0]


@pytest.mark.parametrize(
    ("pairs", "meta", "why"),
    [
        ([GOOD, [0, 9, "semantic", 0.9, 1, 1]], {}, "similar.jsonl, line 2: symbol 9 is not in the index"),
        ([[0, 4, "semantic", 0.9, 1, 1]], {}, "similar.jsonl, line 1: symbol 4 has no file"),
        ([[0, 1, "semantic", 1.5, 1, 1]], {}, "similar.jsonl, line 1: 1.5 is not a number from 0 to 1"),
        ([[0, 1, "semantic", 0.9, 1, -0.1]], {}, "similar.jsonl, line 1: -0.1 is not a number from 0 to 1"),
        ([[1, 0, "semantic", 0.9, 1, 1]], {}, "similar.jsonl, line 1: symbol 1 does not come before symbol 0"),
        ([[0, 1, "magic", 0.9, 1, 1]], {}, "unknown kind of similarity 'magic'"),
        ([GOOD, GOOD], {}, "similar.jsonl, line 2: symbols 0 and 1 have a semantic line already"),
        ([GOOD[:4]], {}, "similar.jsonl, line 1: "),
        ([GOOD], {"counts": {"pairs": 2}}, "similar.json counts 2 pairs, similar.jsonl has 1 lines"),
        ([GOOD], {"format": 2}, "similar.json has format 2"),
    ],
)
def test_broken_pairs_leave_everything_else_as_it_is(client, index, pairs, meta, why):
    c, load = index
    _, _, tmp_path = client
    state = load(SHAPES, similar=pairs, similar_meta=meta)
    assert (state["current"]["id"], state["failed"], state["current"]["similar"]) == (1, None, None)
    assert why in state["current"]["similar_note"]
    assert rows_by_index(code.SIMILAR) == {} and rows_by_index(code.SYMBOL) == {1: 5}

    # Loaded alone they are refused, and the pairs in use stay
    before = load(SHAPES, similar=SHAPE_PAIRS)
    write_similar(tmp_path / "reports" / "code-index", pairs, **meta)
    r = c.post("/api/code/similar", json={"dir": "code-index"})
    assert r.status_code == 422 and why in r.json()["detail"]
    assert c.get("/api/code/index").json() == before
    assert pairs_of(c) == [(1, 2), (0, 1), (0, 2)]


def test_pairs_loaded_alone_replace_those_in_use(client, index):
    c, load = index
    _, _, tmp_path = client
    folder = tmp_path / "reports" / "code-index"

    def post(**body):
        r = c.post("/api/code/similar", json=body)
        return r.status_code, r.json()

    assert post(dir="..")[0] == post(dir=".")[0] == 422
    status, answer = post()
    assert status == 404 and "similar.json, similar.jsonl" in answer["detail"]
    folder.mkdir(parents=True)
    write_similar(folder, SHAPE_PAIRS)
    status, answer = post()
    assert status == 404 and "index-code" in answer["detail"]

    load(SHAPES, similar=SHAPE_PAIRS)
    assert pairs_of(c) == [(1, 2), (0, 1), (0, 2)]
    before = kept._changes
    write_similar(folder, [[1, 3, "token", 0.6, 9, 0.6]])
    status, answer = post()
    assert (status, answer["pairs"], answer["by_kind"]) == (200, 1, {"semantic": 0, "token": 1})
    assert c.get("/api/code/index").json()["current"]["similar"] == answer
    assert pairs_of(c) == [(1, 3)] and rows_by_index(code.SIMILAR) == {1: 1}
    assert kept._changes == before
    # None at all is an answer too, and not the same as no files
    write_similar(folder, [])
    assert post()[1]["pairs"] == 0 and pairs_of(c) == []

    with code._busy:
        assert post()[0] == 409
    (folder / "similar.jsonl").unlink()
    assert post()[0] == 404


def test_the_symbols_similar_to_one(client, index):
    c, load = index
    load(SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)

    def get(id):
        r = c.get("/api/code/similar", params={"id": id})
        assert r.status_code == 200, r.text
        return r.json()

    area = get("scx-a::area")
    assert area["index"] == {"commit": "c" * 40, "built_at": BUILT_AT}
    whole = c.get("/api/code/symbol", params={"id": "size"}).json()
    size = {k: v for k, v in whole.items() if k not in ("index", "relations")}
    assert set(area["symbol"]) == set(size) and area["symbol"]["n"] == 0
    # One row for a pair that both found: the numbers are those of the higher score
    both = {"score": 0.9, "by": {"semantic": 0.9, "token": 0.7}, "lines": 10, "same": 0.4}
    assert area["similar"][0] == size | both
    assert [(s["n"], s["score"], s["by"]) for s in area["similar"][1:]] == [(2, 0.85, {"semantic": 0.85})]
    # The same pair from the other side
    assert [(s["n"], s["score"]) for s in get("1")["similar"]] == [(2, 1.0), (0, 0.9)]
    assert {k: get("size")["similar"][1][k] for k in both} == both
    assert get("alone")["similar"] == []

    r = c.get("/api/code/similar", params={"id": "area"})
    assert r.status_code == 409
    assert [(s["n"], s["similar"]) for s in r.json()["detail"]["candidates"]] == [(0, 2), (2, 2)]
    assert c.get("/api/code/similar", params={"id": "nothing"}).status_code == 404


def test_the_list_of_pairs(client, index):
    c, load = index
    load(SHAPES, similar=SHAPE_PAIRS)
    r = c.get("/api/code/similar")
    assert (r.headers["X-Code-Commit"], r.headers["X-Code-Built-At"]) == ("c" * 40, BUILT_AT)
    first = r.json()[0]
    assert (first["a"]["id"], first["b"]["id"]) == ("scx-a::size", "scx-b::area")
    numbers = {k: v for k, v in first.items() if k not in ("a", "b")}
    assert numbers == {"score": 1.0, "by": {"token": 1.0}, "lines": 12, "same": 1.0}

    assert pairs_of(c) == [(1, 2), (0, 1), (0, 2)]
    assert pairs_of(c, crate="scx-b") == [(1, 2), (0, 2)]
    assert pairs_of(c, crate="scx-b, scx-a") == [(1, 2), (0, 1), (0, 2)]
    assert pairs_of(c, crate="scx") == []
    assert pairs_of(c, kind="token") == [(1, 2), (0, 1)]
    assert pairs_of(c, kind="semantic") == [(0, 1), (0, 2)]
    assert (pairs_of(c, across=1), pairs_of(c, across=0)) == ([(1, 2), (0, 2)], [(0, 1)])
    assert pairs_of(c, min=0.9) == [(1, 2), (0, 1)]
    assert pairs_of(c, min_same=0.95) == [(1, 2), (0, 2)]
    assert pairs_of(c, sort="same") == [(1, 2), (0, 2), (0, 1)]
    assert pairs_of(c, sort="lines") == [(0, 2), (1, 2), (0, 1)]
    r = c.get("/api/code/similar", params={"limit": 1, "offset": 1})
    assert (r.headers["X-Total-Count"], [p["b"]["n"] for p in r.json()]) == ("3", [1])
    for wrong in ({"kind": "magic"}, {"sort": "name"}, {"min": 2}, {"limit": 201}, {"id": ""}):
        assert c.get("/api/code/similar", params=wrong).status_code == 422, wrong


def test_every_symbol_says_how_many_are_like_it(client, index):
    c, load = index
    load(SHAPES, SHAPE_CALLS, similar=[*SHAPE_PAIRS[:2], [1, 2, "token", 1, 1, 1]])
    counts = {0: 1, 1: 2, 2: 1, 3: 0, 4: 0}
    # Of the nearest, by whichever scan; a symbol without a similar one has no score
    scores = {0: 0.9, 1: 1.0, 2: 1.0, 3: None, 4: None}

    def check(symbols, ns):
        found = {s["n"]: (s["similar"], s.get("similar_score")) for s in symbols}
        assert found == {n: (counts[n], scores[n]) for n in ns}
        assert all(("similar_score" in s) == (s["similar"] > 0) for s in symbols)

    check(c.get("/api/code/symbols").json(), counts)
    check([c.get("/api/code/symbol", params={"id": "size"}).json()], [1])
    check(c.get("/api/code/outline", params={"file": LIB}).json()["symbols"], [0, 1, 2, 3])
    around = tree(c, "scx-a::area")
    check([around["root"], *around["up"], *around["down"], *around["similar"]], [0, 3, 4, 1])
    check(c.get("/api/code/symbol", params={"id": "area"}).json()["detail"]["candidates"], [0, 2])
    assert found(c, "", similar=1) == [s["id"] for s in SHAPES[:3]]
    assert found(c, "area", similar=1, crate="scx-b") == ["scx-b::area"]
    assert len(found(c, "", similar=0)) == 5


def test_the_tree_has_the_similar_ones_of_its_root(client, index, monkeypatch):
    c, load = index
    load(SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)
    around = tree(c, "scx-a::area")
    assert around["similar"] == c.get("/api/code/similar", params={"id": "0"}).json()["similar"]
    assert around["cut"]["similar"] == NO_CUT
    # They are on no side, and nothing of theirs is
    assert [x["n"] for x in around["up"] + around["down"]] == [3, 4]
    assert tree(c, "alone")["similar"] == []
    without = tree(c, "scx-a::area", similar=0)
    assert set(around) - set(without) == {"similar"} and set(without["cut"]) == {"up", "down"}
    assert (without["up"], without["down"]) == (around["up"], around["down"])

    monkeypatch.setattr(code, "TREE_SIMILAR", 1)
    cut = tree(c, "scx-a::area")
    assert ([x["n"] for x in cut["similar"]], cut["cut"]["similar"]) == ([1], {"more": 1, "why": "limit"})


def test_the_counts_cost_no_query_per_symbol(client, index):
    c, load = index
    asked = []
    event.listen(app_main.engine, "before_cursor_execute", lambda *a: asked.append(a[2]))

    def queries(n):
        load([{"id": f"scx-a::f{i}"} for i in range(n)], similar=[[0, i, "token", 1, 1, 1] for i in range(1, n)])
        asked.clear()
        assert len(c.get("/api/code/outline", params={"file": LIB}).json()["symbols"]) == n
        assert len(tree(c, "f0")["similar"]) == min(n - 1, 25)
        assert len(pairs_of(c, limit=200)) == n - 1
        return len(asked)

    assert queries(3) == queries(120)


# ─────────────────────────── several commits ───────────────────────────

LIB_B = "crates/scx-b/src/lib.rs"
OLD = {"commit": "a1" * 20, "commit_date": "2026-12-31T09:30:00+02:00", "commit_subject": "The first"}
NEW = {"commit": "b2" * 20, "commit_date": "2026-12-31T08:00:00+00:00", "commit_subject": "The second"}
# `same` is called by `left` and calls `core::old`, later by `fresh` and calls nothing
OLD_SYMBOLS = [
    {"id": "scx-a::m", "kind": "mod", "end": 50, "hash": "m1"},
    {"id": "scx-a::m::same"},
    {"id": "scx-a::m::text", "start": 10, "end": 12, "hash": "t1"},
    {"id": "scx-a::m::sig", "hash": "s1", "sig": "fn sig()"},
    {"id": "scx-a::m::gone"},
    {"id": "scx-a::m::left"},
    {"id": "core::old", "external": True, "origin": "std"},
]
OLD_CALLS = [[5, 1, "calls", 1, 1], [1, 6, "calls", 1, 1]]
NEW_SYMBOLS = [
    {"id": "scx-a::m", "kind": "mod", "end": 60, "hash": "m2"},
    {"id": "scx-a::m::fresh"},
    {"id": "scx-a::m::same"},
    {"id": "scx-a::m::text", "start": 20, "end": 25, "hash": "t2"},
    {"id": "scx-a::m::sig", "hash": "s2", "sig": "fn sig(x: u8)"},
    {"id": "scx-a::m::left"},
    {"id": "scx-b::far", "file": 1},
]
NEW_CALLS = [[1, 2, "calls", 1, 1]]


@pytest.fixture()
def two(index):
    """The newer of two commits is loaded first."""
    c, load = index
    load(NEW_SYMBOLS, NEW_CALLS, paths=(LIB, LIB_B), **NEW)
    load(OLD_SYMBOLS, OLD_CALLS, **OLD)
    return c, load


def names(symbols) -> list[str]:
    return [s["name"] for s in symbols]


def test_the_newest_commit_answers_and_others_can_be_named(two):
    c, _ = two
    state = c.get("/api/code/index").json()
    assert [(i["commit"], i["default"], i["commit_subject"]) for i in state["indexes"]] == [
        (NEW["commit"], True, "The second"),
        (OLD["commit"], False, "The first"),
    ]
    assert state["current"] == state["indexes"][0] and state["current"]["commit_date"] == NEW["commit_date"]
    assert found(c, "fresh") == found(c, "fresh", commit="latest") == ["scx-a::m::fresh"]
    assert found(c, "gone") == [] and found(c, "gone", commit="a1a1") == ["scx-a::m::gone"]
    assert found(c, "gone", commit="A1" * 20) == ["scx-a::m::gone"]
    for address in ("symbols", "crates", "files", "similar"):
        r = c.get(f"/api/code/{address}", params={"commit": "a1a1"})
        assert r.headers["X-Code-Commit"] == OLD["commit"], address
    for address, q in (("tree", {"id": "m::same"}), ("outline", {"file": LIB}), ("similar", {"id": "m::same"})):
        body = c.get(f"/api/code/{address}", params=q | {"commit": "a1a1"}).json()
        assert body["index"]["commit"] == OLD["commit"], address
    assert c.get("/api/code/symbol", params={"id": "same", "commit": "a1a1"}).json()["n"] == 1
    # In memory: the newest and one other
    assert {default: at[0] for default, (at, _) in code._kept.held.items()} == {True: 1, False: 2}


def test_a_commit_that_cannot_be_named_like_this(two):
    c, load = two
    load([{"id": "scx-a::x"}], commit="a1a1" + "f" * 36)

    def ask(commit):
        r = c.get("/api/code/symbols", params={"commit": commit})
        return r.status_code, r.json()["detail"] if r.status_code != 200 else ""

    status, detail = ask("dead")
    assert status == 404 and "a1a1a1a1a1a1" in detail and "b2b2b2b2b2b2" in detail
    status, detail = ask("a1a1")
    assert status == 409 and "a1a1ffffffff" in detail and "b2b2" not in detail
    assert (ask("a1a")[0], ask("a1a1f")[0], ask("a1a1a")[0]) == (422, 200, 200)


def test_a_commit_replaces_itself_and_the_oldest_goes(client, index, monkeypatch):
    c, load = index
    monkeypatch.setattr(code, "KEEP", 2)

    def day(n):
        state = load([{"id": f"scx-a::d{n}"}], commit=str(n) * 40, commit_date=f"2026-12-0{n}T00:00:00Z")
        return [i["commit"][0] for i in state["indexes"]]

    assert (day(2), day(3), day(2)) == (["2"], ["3", "2"], ["3", "2"])
    assert set(rows_by_index(code.SYMBOL)) == {2, 3}
    assert day(4) == ["4", "3"]
    # Older than all that are there: it was asked for just now, so it stays
    assert day(1) == ["4", "1"]
    assert set(rows_by_index(code.SYMBOL)) == {4, 5}
    # Without a date it counts as older than those with one
    assert [i["commit"][0] for i in load([{"id": "scx-a::x"}])["indexes"]] == ["4", "c"]


def test_an_index_can_be_dropped(two):
    c, _ = two
    assert c.get("/api/code/diff").status_code == 200
    with code._busy:
        assert c.delete("/api/code/index", params={"commit": "b2b2"}).status_code == 409
    r = c.delete("/api/code/index", params={"commit": "b2b2"})
    assert (r.status_code, r.json()["commit"]) == (200, NEW["commit"])
    for table in (code.FILE, code.SYMBOL, code.EDGE):
        assert set(rows_by_index(table)) == {2}, table.name
    for table in (code.SIMILAR, code.METRICS):
        assert 1 not in rows_by_index(table), table.name
    with app_main.engine.begin() as conn:
        assert conn.scalar(select(func.count()).select_from(code.INDEX)) == 1
    assert c.get("/api/code/index").json()["current"]["commit"] == OLD["commit"]
    assert found(c, "gone") == ["scx-a::m::gone"]
    assert not [k for k in code._diffs if 1 in (k[0], k[2])]
    r = c.get("/api/code/diff")
    assert r.status_code == 404 and "a1a1a1a1a1a1" in r.json()["detail"]
    assert c.delete("/api/code/index", params={"commit": "b2b2"}).status_code == 404
    assert c.delete("/api/code/index").status_code == 422


def test_how_much_changed(two):
    c, _ = two
    body = c.get("/api/code/diff").json()
    assert (body["from"]["commit"], body["to"]["commit"]) == (OLD["commit"], NEW["commit"])
    assert body["from"]["commit_subject"] == "The first" and "files" not in body
    assert body["counts"] == {"added": 2, "removed": 2, "changed": 2}
    crates = [("core", 0, 1, 0), ("scx-a", 1, 1, 2), ("scx-b", 1, 0, 0)]
    assert [tuple(r.values()) for r in body["crates"]] == crates
    files = c.get("/api/code/diff", params={"crate": "scx-a"}).json()["files"]
    assert files == [{"path": LIB, "added": 1, "removed": 1, "changed": 2}]
    # The other way round, and with itself
    back = c.get("/api/code/diff", params={"from": "b2b2", "to": "a1a1"}).json()
    assert back["counts"] == {"added": 2, "removed": 2, "changed": 2}
    same = c.get("/api/code/diff", params={"from": "a1a1", "to": "a1a1"}).json()
    assert same["counts"] == {"added": 0, "removed": 0, "changed": 0} and same["crates"] == []
    # Nothing is older than the older one
    assert c.get("/api/code/diff", params={"to": "a1a1"}).status_code == 404


def test_which_symbols_changed(two):
    c, _ = two

    def ask(**q):
        r = c.get("/api/code/diff/symbols", params=q)
        assert r.status_code == 200, r.text
        return r.json(), int(r.headers["X-Total-Count"])

    rows, total = ask()
    assert [(s["change"], s["name"]) for s in rows] == [
        ("added", "fresh"),
        ("changed", "sig"),
        ("removed", "gone"),
        ("changed", "text"),
        ("added", "far"),
        ("removed", "old"),
    ]
    assert total == 6
    _, sig, gone, text, _, _ = rows
    assert (sig["sig"], sig["sig_was"], sig["lines_was"]) == ("fn sig(x: u8)", "fn sig()", [4, 4])
    assert (text["start"], text["lines_was"], "sig_was" in text) == (20, [10, 12], False)
    # One that is gone is described as it was
    assert (gone["n"], gone["path"], "lines_was" in gone) == (4, LIB, False)

    assert names(ask(change="added,removed", crate="scx-a")[0]) == ["fresh", "gone"]
    assert names(ask(file="scx-b/src/lib.rs")[0]) == ["far"]
    assert ask(kind="mod") == ([], 0)
    rows, total = ask(limit=2, offset=1)
    assert (names(rows), total) == (["sig", "gone"], 6)
    assert c.get("/api/code/diff/symbols", params={"change": "moved"}).status_code == 422


def test_what_changed_around_a_symbol(two):
    c, _ = two

    def ask(id):
        return c.get("/api/code/diff/symbol", params={"id": id}).json()

    same = ask("same")
    assert (same["from"]["n"], same["to"]["n"], same["change"]) == (1, 2, "")
    assert (names(same["callers"]["added"]), names(same["callers"]["removed"])) == (["fresh"], ["left"])
    assert (names(same["callees"]["added"]), names(same["callees"]["removed"])) == ([], ["old"])
    assert same["callers"]["more"] == {"added": 0, "removed": 0}
    assert (ask("text")["change"], ask("m")["change"]) == ("changed", "")
    fresh, gone = ask("fresh"), ask("gone")
    assert (fresh["from"], fresh["change"], names(fresh["callees"]["added"])) == (None, "added", ["same"])
    assert (gone["to"], gone["change"], gone["from"]["n"]) == (None, "removed", 4)
    assert c.get("/api/code/diff/symbol", params={"id": "nothing"}).status_code == 404


def test_since_marks_what_is_different(two):
    c, _ = two
    since = {"since": "a1a1"}
    marks = {"m": "", "fresh": "added", "same": "", "text": "changed", "sig": "changed", "left": "", "far": "added"}

    def check(symbols):
        assert symbols and {s["name"]: s["change"] for s in symbols} == {s["name"]: marks[s["name"]] for s in symbols}

    check(c.get("/api/code/symbols", params=since).json())
    around = tree(c, "same", **since)
    check([around["root"], *around["up"]])
    outline = c.get("/api/code/outline", params={"file": LIB, **since}).json()
    check(outline["symbols"])
    assert outline["file"]["changes"] == {"added": 1, "removed": 1, "changed": 2}
    assert names(outline["removed"]) == ["gone"]
    crates = c.get("/api/code/crates", params=since).json()
    assert [r["changes"]["added"] for r in crates] == [1, 1]
    files = c.get("/api/code/files", params={"crate": "scx-b", **since}).json()
    assert files[0]["changes"] == {"added": 1, "removed": 0, "changed": 0}
    # Without it nothing says so
    assert "change" not in tree(c, "same")["root"]
    assert "removed" not in c.get("/api/code/outline", params={"file": LIB}).json()
    assert c.get("/api/code/symbols", params={"since": "dead"}).status_code == 404


def test_two_commits_are_compared_once(two):
    c, _ = two
    asked = []
    event.listen(app_main.engine, "before_cursor_execute", lambda *a: asked.append(a[2]))
    for _ in range(3):
        c.get("/api/code/symbols", params={"since": "a1a1"})
    assert len([s for s in asked if "text_hash !=" in s]) == 1


def test_pairs_go_to_the_index_they_belong_to(two, client):
    c, load = two
    _, _, tmp_path = client
    folder = tmp_path / "reports" / "code-index"
    built = {"built_at": "2026-12-01T00:00:00Z"}
    load(OLD_SYMBOLS, OLD_CALLS, **OLD, **built)
    write_similar(folder, [[1, 2, "token", 1, 1, 1]], **built)
    r = c.post("/api/code/similar")
    assert (r.status_code, r.headers["X-Code-Commit"]) == (200, OLD["commit"])
    assert (pairs_of(c), pairs_of(c, commit="a1a1")) == ([], [(1, 2)])
    # Named, it has to be that one
    assert c.post("/api/code/similar", params={"commit": "b2b2"}).status_code == 409


# ─────────────────────────── the tree ───────────────────────────


def test_the_tree_goes_both_ways(client, index):
    c, load = index
    load()
    down = tree(c, "alpha")
    assert (down["index"], down["root"]["n"], down["up"]) == (ABOUT, 0, [])
    assert short(down["down"]) == [
        ("beta", 1, "calls", 0, ""),
        ("Thing", 1, "uses", 0, ""),
        ("Kind", 1, "uses", 0, ""),
        ("Round", 1, "uses", 0, ""),
        ("push", 1, "calls", 0, ""),
        ("Shape", 2, "implements", 0, ""),
    ]
    beta, thing, _, _, push, shape = down["down"]
    assert (beta["parent"], beta["times"], beta["at"]) == (0, 2, 3)
    assert (beta["path"], beta["start"], beta["end"]) == (LIB, 8, 10)
    assert (shape["parent"], push["external"], push["path"]) == (thing["n"], True, None)
    # A node has the fields of the root, and those of its place in the tree
    place = {"depth", "parent", "via", "times", "at", "more", "why"}
    assert set(beta) - {"owner"} == (set(down["root"]) - {"owner"}) | place

    up = tree(c, "beta", down=0)
    assert [(x["n"], x["parent"], x["depth"], x["via"], x["at"]) for x in up["up"]] == [
        (0, 1, 1, "calls", 3),
        (8, 1, 1, "calls", 21),
        (7, 8, 2, "implementation_of", 21),
    ]
    assert up["down"] == [] and up["cut"] == {"up": NO_CUT, "down": NO_CUT, "similar": NO_CUT}


def test_depth_limit_and_kinds(client, index):
    c, load = index
    load()
    one = tree(c, "alpha", down=1)
    assert short(one["down"])[1] == ("Thing", 1, "uses", 1, "depth")
    none = tree(c, "alpha", down=0)
    assert (none["down"], none["cut"]["down"]) == ([], {"more": 5, "why": "depth"})
    # The most often used come first
    two = tree(c, "alpha", down=1, limit=2)
    assert ([x["name"] for x in two["down"]], two["cut"]["down"]) == (["beta", "Thing"], {"more": 3, "why": "limit"})
    assert [x["name"] for x in tree(c, "alpha", kinds="calls")["down"]] == ["beta", "push"]
    assert tree(c, "Shape::area", kinds="calls,uses")["down"] == []
    assert c.get("/api/code/tree", params={"id": "alpha", "kinds": "calls,likes"}).status_code == 422


def test_trait_methods_lead_to_each_other(client, index):
    c, load = index
    load()
    trait = tree(c, "Shape::area")
    assert trait["up"] == []
    assert short(trait["down"]) == [("area", 1, "implemented_by", 0, ""), ("beta", 2, "calls", 0, "")]
    assert trait["down"][0]["id"] == "scx-a::scx_a::<Thing as Shape>::area"
    method = tree(c, "<Thing as Shape>::area")
    assert [(x["id"], x["via"]) for x in method["up"]] == [("scx-a::scx_a::Shape::area", "implementation_of")]
    assert [x["name"] for x in method["down"]] == ["beta"]
    # A type and its trait are related as they are written, and in no other way
    assert [(x["name"], x["via"]) for x in tree(c, "Shape", up=1)["up"]] == [("Thing", "implements")]
    assert [(x["name"], x["via"]) for x in tree(c, "Thing", up=0)["down"]] == [("Shape", "implements")]
    assert tree(c, "Shape")["down"] == []
    # Both turned words come and go with `implements`
    assert [x["via"] for x in tree(c, "Shape::area", kinds="implements")["down"]] == ["implemented_by"]
    assert [x["via"] for x in tree(c, "<Thing as Shape>::area", kinds="implements")["up"]] == ["implementation_of"]
    assert tree(c, "<Thing as Shape>::area", kinds="calls,uses")["up"] == []

    # The callers of the trait's method follow, but not its other implementations
    load(
        [{"id": f"scx-a::{x}"} for x in ("S::go", "<A as S>::go", "<B as S>::go", "by_trait", "by_b")],
        [[1, 0, "implements", 1, 2], [2, 0, "implements", 1, 3], [3, 0, "calls", 1, 4], [4, 2, "calls", 1, 5]],
    )
    assert short(tree(c, "<A as S>::go", up=3)["up"]) == [
        ("go", 1, "implementation_of", 0, ""),
        ("by_trait", 2, "calls", 0, ""),
    ]


def test_a_symbol_stands_once_on_a_side(client, index):
    c, load = index
    names = [{"id": f"scx-a::{x}"} for x in ("a", "b", "c", "d")]
    # a -> b, c; b -> c, d; c -> d; d -> a, and a calls itself
    pairs = [(0, 0), (0, 1), (0, 2), (1, 2), (1, 3), (2, 3), (3, 0)]
    load(names, [[x, y, "calls", 1, 1] for x, y in pairs])
    down = tree(c, "a", down=9)["down"]
    placed = [(x["name"], x["depth"], x["parent"], x["more"]) for x in down]
    assert placed == [("b", 1, 0, 0), ("c", 1, 0, 0), ("d", 2, 1, 0)]
    # What stands elsewhere on the side is not missing
    assert short(tree(c, "a", down=1)["down"]) == [("b", 1, "calls", 1, "depth"), ("c", 1, "calls", 1, "depth")]


def test_hubs_and_outside_symbols_are_not_followed(client, index):
    c, load = index
    outside = {"id": "core::fmt::Display::fmt", "external": True}
    names = ["leaf", "log", "w1", "w2", "w3", "show", "<X as Display>::fmt", "<Y as Display>::fmt"]
    calls = [(1, 0), (2, 1), (3, 1), (4, 1), (5, 8)]
    load(
        [*({"id": f"scx-a::{x}"} for x in names), outside],
        [[x, y, "calls", 1, 1] for x, y in calls] + [[x, 8, "implements", 1, 1] for x in (6, 7)],
    )
    assert short(tree(c, "leaf", hub=2)["up"]) == [("log", 1, "calls", 3, "hub")]
    assert len(tree(c, "leaf", hub=3)["up"]) == 4
    # The symbol that was asked for is always read
    assert len(tree(c, "log", hub=2, up=1)["up"]) == 3

    assert short(tree(c, "show", down=5)["down"]) == [("fmt", 1, "calls", 2, "external")]
    assert short(tree(c, "show", down=5, hub=1)["down"]) == [("fmt", 1, "calls", 2, "external")]
    assert short(tree(c, "<X as Display>::fmt", up=5)["up"]) == [("fmt", 1, "implementation_of", 1, "external")]
    asked = tree(c, "Display::fmt")
    assert [x["name"] for x in asked["up"]] == ["show"]
    assert [x["via"] for x in asked["down"]] == ["implemented_by", "implemented_by"]


def test_outside_symbols_come_last(client, index):
    c, load = index
    # The numbers and how often they are used speak for the outside ones
    load(
        [
            {"id": "core::S::go", "external": True},
            {"id": "core::add", "external": True},
            {"id": "core::mul", "external": True},
            {"id": "scx-a::<A as S>::go"},
            {"id": "scx-a::rare"},
            {"id": "scx-a::often"},
        ],
        [
            [3, 0, "implements", 9, 1],
            [3, 1, "calls", 7, 1],
            [3, 2, "calls", 8, 1],
            [3, 4, "calls", 1, 1],
            [3, 5, "calls", 2, 1],
            [4, 3, "calls", 1, 1],
            [5, 3, "calls", 2, 1],
        ],
    )

    def names(side, **q):
        answer = tree(c, "3", up=1, down=1, **q)
        return [x["name"] for x in answer[side]], answer["cut"][side]

    assert names("down") == (["often", "rare", "mul", "add"], NO_CUT)
    assert names("up") == (["often", "rare", "go"], NO_CUT)
    assert names("down", limit=2) == (["often", "rare"], {"more": 2, "why": "limit"})
    assert names("down", limit=3) == (["often", "rare", "mul"], {"more": 1, "why": "limit"})
    # The same one step further, where the relations are read in another way
    assert [x["name"] for x in tree(c, "often", down=2, limit=2)["down"]] == ["go", "rare", "mul"]


def test_a_tree_without_outside_symbols(client, index):
    c, load = index
    outside = [{"id": f"core::{x}", "external": True} for x in ("a", "b", "c")]
    load(
        [{"id": "scx-a::root"}, {"id": "scx-a::one"}, {"id": "scx-a::two"}, *outside],
        [[0, n, "calls", 9, 1] for n in (3, 4, 5)]
        + [[0, n, "calls", 1, 1] for n in (1, 2)]
        + [[1, n, "calls", 1, 1] for n in (3, 4, 5)],
    )
    assert len(tree(c, "root", external=1)["down"]) == len(tree(c, "root")["down"]) == 5
    without = tree(c, "root", external=0)
    assert short(without["down"]) == [("one", 1, "calls", 0, ""), ("two", 1, "calls", 0, "")]
    assert without["cut"] == {"up": NO_CUT, "down": NO_CUT, "similar": NO_CUT}
    # Neither `limit`, nor `hub`, nor `more` counts them
    few = tree(c, "root", external=0, limit=1, hub=2, down=1)
    assert short(few["down"]) == [("one", 1, "calls", 0, "")]
    assert few["cut"]["down"] == {"more": 1, "why": "limit"}
    with_them = tree(c, "root", limit=1, down=1)
    assert short(with_them["down"]) == [("one", 1, "calls", 3, "depth")]
    assert with_them["cut"]["down"] == {"more": 4, "why": "limit"}
    # One that is asked for is still answered
    assert [x["name"] for x in tree(c, "core::a", external=0)["up"]] == ["root", "one"]


def test_a_side_ends_at_400_symbols_and_costs_no_query_per_symbol(client, index):
    c, load = index
    asked = []
    event.listen(app_main.engine, "before_cursor_execute", lambda *a: asked.append(a[2]))

    def wide(n):
        """A symbol that calls `n` others, each of which calls `n` of its own."""
        first = [[0, i + 1, "calls", 1, 1] for i in range(n)]
        second = [[i + 1, 1 + n + i * n + k, "calls", 1, 1] for i in range(n) for k in range(n)]
        load([{"id": f"scx-a::f{i}"} for i in range(1 + n + n * n)], first + second)
        asked.clear()
        side = tree(c, "f0", limit=50)["down"]
        return side, len(asked)

    small, few = wide(2)
    assert len(small) == 6
    side, queries = wide(30)
    assert queries == few <= 12
    assert len(side) == 400
    assert {x["why"] for x in side} == {"", "size"}
    assert sum(x["more"] for x in side) == 930 - 400
