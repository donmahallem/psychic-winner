"""The commands of the CLI for the code index, run against the tracker of the tests."""

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import shutil

import pytest

from app import code
from tests.test_code import (
    FIXTURE,
    LIB,
    LIB_B,
    NEW,
    NEW_CALLS,
    NEW_SYMBOLS,
    OLD,
    OLD_CALLS,
    OLD_SYMBOLS,
    SHAPE_CALLS,
    SHAPE_PAIRS,
    SHAPE_SCORES,
    SHAPES,
    write_index,
    write_metrics,
    write_similar,
)

CLI = Path(__file__).resolve().parent.parent / "cli.py"
pytestmark = pytest.mark.skipif(not CLI.is_file(), reason="the image has no cli.py")
if CLI.is_file():
    spec = importlib.util.spec_from_file_location("cli_code", CLI)
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)

SRC = "crates/scx-a/src/lib.rs"
ALPHA = f"scx-a::scx_a::alpha  {SRC}:1-6  pub fn alpha(t: &Thing) -> usize"
BETA = f"scx-a::scx_a::beta  {SRC}:8-10  fn beta()"
AREA = f"scx-a::scx_a::Shape::area  {SRC}:18-18  fn area(&self) -> f64"
THING_AREA = f"scx-a::scx_a::<Thing as Shape>::area  {SRC}:21-21  fn area(&self) -> f64"
LAST = json.loads((FIXTURE / "symbols.jsonl").read_text(encoding="utf-8").splitlines()[-1])
PUSH = f"alloc::vec::Vec::push  [{LAST.get('origin', 'crate')}]  pub fn push(&mut self, value: T)"
NO_PAIRS = (
    "No pairs of similar symbols: there were no files of them. code-index\\run_similar.ps1 writes them, "
    "`cli.py index-similar` loads them."
)


@pytest.fixture()
def run(client, monkeypatch, capsys):
    """Runs `cli.py ARGS` on the fixture. Gives the lines it prints and what it exits with."""
    c, _, tmp_path = client
    shutil.copytree(FIXTURE, tmp_path / "reports" / "code-index")
    monkeypatch.setattr(code, "_start", lambda run: run())
    monkeypatch.setattr(cli, "CODE_POLL", 0)
    monkeypatch.setattr(cli, "_age", lambda built_at: "3 hours old")

    def req(base, method, path, body=None, also=(), heads=None):
        # The tracker runs in this process here. What it logs is not what the CLI prints.
        with contextlib.redirect_stdout(io.StringIO()):
            r = c.request(method, path, json=body)
        if r.status_code >= 400 and r.status_code not in also:
            raise SystemExit(f"HTTP {r.status_code} {method} {path}: {r.text}")
        if heads is not None:
            heads.update(r.headers)
        return r.json()

    monkeypatch.setattr(cli, "_req", req)

    def go(*argv: str) -> tuple[list[str], object]:
        monkeypatch.setattr("sys.argv", ["cli.py", *argv])
        code = None
        try:
            cli.main()
        except SystemExit as e:
            code = e.code
        return capsys.readouterr().out.splitlines(), code

    return go, tmp_path / "reports"


def test_index_code_waits_until_the_index_is_in_use(run):
    go, reports = run
    assert go("index-code") == (
        [
            "Loading 10 symbols and 8 relations of an unknown commit (load 1).",
            "Done, it is in use: 9 symbols of scx, the others from outside.",
            NO_PAIRS,
        ],
        None,
    )
    lines, code = go("index-code", "--json")
    assert (json.loads("\n".join(lines))["counts"]["symbols"], code) == (9, None)
    assert go("index-code", "--no-wait")[0][-1].startswith("Not waiting for it")

    write_index(reports / "bad", [{"id": "scx-a::one"}], [[0, 5, "calls", 1, 1]])
    lines, code = go("index-code", "--dir", "bad")
    assert len(lines) == 1
    assert code.startswith("Load 4 failed, the index in use stays as it was: edges.jsonl, line 1")
    assert "HTTP 422" in go("index-code", "--dir", "..")[1]


def test_index_code_shows_how_far_it_is(run, monkeypatch):
    go, _ = run
    row = {"id": 5, "commit": "ab" * 20, "of": {"files": 1000, "symbols": 1000, "edges": 2000}}
    steps = [(0, 0, 0), (1000, 0, 0), (1000, 100, 0), (1000, 1000, 1900)]
    loading = [{**row, "read": dict(zip(("files", "symbols", "edges"), s, strict=True))} for s in steps]
    answers = [loading[0]]
    answers += [{"indexes": [{"id": 4}], "loading": x, "failed": None} for x in loading]
    ready = {"id": 5, "counts": {"symbols": 990}, "default": True}
    answers += [{"indexes": [ready, {"id": 4}], "loading": None, "failed": None}]
    monkeypatch.setattr(cli, "_req", lambda *a, **k: answers.pop(0))
    assert go("index-code")[0] == [
        "Loading 1,000 symbols and 2,000 relations of ababababab (load 5).",
        "  25% (1,000 of 4,000 lines)",
        "  97% (3,900 of 4,000 lines)",
        "Done, it is in use: 990 symbols of scx, the others from outside.",
        NO_PAIRS,
    ]
    # Another load came after it
    answers += [loading[0], {"indexes": [{"id": 6}], "loading": None, "failed": None}]
    assert go("index-code")[1] == "Load 5 is over, and another one came after it."


def test_symbols(run):
    go, _ = run
    assert "No code index is loaded yet" in go("symbols", "area")[1]
    go("index-code")
    assert go("symbols", "area")[0] == [
        "Index of an unknown commit, 3 hours old: 2 of 2 symbols",
        f"fn       {AREA}",
        f"fn       {THING_AREA}",
    ]
    assert go("symbols", "are", "--limit", "1")[0][0].endswith("1 of 2 symbols")
    assert go("symbols", "push", "--crate", "alloc", "--kind", "fn")[0][1:] == [f"fn       {PUSH}"]
    assert [s["n"] for s in json.loads("\n".join(go("symbols", "beta", "--json")[0]))] == [1]


def test_symbols_asks_once(run, monkeypatch):
    go, reports = run
    write_index(reports / "one", [{"id": "scx-a::one"}], [])
    go("index-code", "--dir", "one")
    asked, ask = [], cli._req
    monkeypatch.setattr(cli, "_req", lambda *a, **k: asked.append(a[2]) or ask(*a, **k))
    assert go("symbols", "one")[0][0] == "Index of cccccccccc, 3 hours old: 1 of 1 symbols"
    assert len(asked) == 1


def test_symbols_finds_a_crate_and_a_pasted_id(run):
    go, _ = run
    go("index-code")
    assert go("symbols", "scx-a")[0][0].endswith("9 of 9 symbols")
    # The shell may hand over an id with spaces in one piece or in several
    for words in (["scx-a::scx_a::<Thing as Shape>::area"], ["scx-a::scx_a::<Thing", "as", "Shape>::area"]):
        assert go("symbols", *words)[0][1:] == [f"fn       {THING_AREA}"]


def test_crates_and_files(run):
    go, reports = run
    paths = ("crates/scx-a/src/lib.rs", "crates/scx-long/src/b.rs", "crates/scx-long/src/a.rs")
    symbols = [{"id": "scx-a::one"}, {"id": "scx-a::Two", "kind": "struct"}, {"id": "std::go", "external": True}]
    symbols[2]["origin"] = "std"
    write_index(reports / "browse", symbols, [], paths=paths)
    go("index-code", "--dir", "browse")
    crates = [
        "scx-a       1 files       99 lines       2 symbols       1 functions",
        "scx-long    2 files      198 lines       0 symbols       0 functions",
    ]
    assert go("crates") == (["Index of cccccccccc, 3 hours old: 2 crates", *crates], None)
    assert go("crates", "--external")[0][1:] == [*crates, "std       [std]  1 symbols"]
    assert [r["crate"] for r in json.loads("\n".join(go("crates", "--json")[0]))] == ["scx-a", "scx-long"]

    assert go("files", "scx-long") == (
        [
            "Index of cccccccccc, 3 hours old: 2 files of scx-long",
            "crates/scx-long/src/a.rs  99 lines  0 symbols",
            "crates/scx-long/src/b.rs  99 lines  0 symbols",
        ],
        None,
    )
    assert len(json.loads("\n".join(go("files", "scx-long", "--json")[0]))) == 2
    lines, code = go("files", "scx-none")
    assert lines[0].endswith("0 files of scx-none") and "crates" in code


def test_files_reads_every_page(run):
    go, reports = run
    write_index(reports / "many", [], [], paths=tuple(f"crates/scx-a/src/f{i:04d}.rs" for i in range(1100)))
    go("index-code", "--dir", "many")
    lines, _ = go("files", "scx-a")
    assert lines[0].endswith("1100 files of scx-a") and len(set(lines)) == 1101


def test_the_outline_sets_in_what_belongs_to_a_type(run):
    go, reports = run
    go("index-code")
    outline = [
        f"Index of an unknown commit, 3 hours old: {SRC}  23 lines  9 symbols",
        "1-6  fn  alpha  pub fn alpha(t: &Thing) -> usize",
        "8-10  fn  beta  fn beta()",
        "13-15  struct  Thing  pub struct Thing",
        "16-16  enum  Kind  pub enum Kind",
        "Kind",
        "  16-16  variant  Round",
        "  16-16  variant  Flat",
        "17-19  trait  Shape  pub trait Shape",
        "Shape",
        "  18-18  fn  area  fn area(&self) -> f64",
        "<Thing as Shape>",
        "  21-21  fn  area  fn area(&self) -> f64",
    ]
    assert go("outline", "lib.rs") == (outline, None)
    assert len(json.loads("\n".join(go("outline", "lib.rs", "--json")[0]))["symbols"]) == 9
    assert "HTTP 404" in go("outline", "nothing.rs")[1]

    paths = ("crates/scx-a/src/lib.rs", "crates/scx-b/src/lib.rs")
    write_index(reports / "two", [{"id": "scx-a::one"}], [], paths=paths)
    go("index-code", "--dir", "two")
    lines, code = go("outline", "lib.rs", "--commit", "cccc")
    assert code == 1 and lines == [
        "2 files fit 'lib.rs'. Name one by its path, or by more of the end of it.",
        "  crates/scx-a/src/lib.rs  99 lines  1 symbols",
        "  crates/scx-b/src/lib.rs  99 lines  0 symbols",
    ]


HEAD = "Index of cccccccccc, 3 hours old"
A_AREA, SIZE, B_AREA = (f"scx-{x}  {SRC}:{n}-{n}" for n, x in enumerate(("a::area", "a::size", "b::area"), 1))
LIKE_SIZE = [
    f"1.00 token  12 lines  100% equal text  fn  {B_AREA}",
    f"0.90 semantic, 0.70 token  10 lines  40% equal text  fn  {A_AREA}",
]


def test_index_code_and_index_similar_say_how_many_pairs_there_are(run):
    go, reports = run
    write_index(reports / "shapes", SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)
    line = "3 pairs of similar symbols among 3 symbols (semantic 2, token 2)."
    assert go("index-code", "--dir", "shapes")[0][-1] == line
    write_similar(reports / "shapes", SHAPE_PAIRS[:1])
    line = f"{HEAD}: 1 pairs of similar symbols among 2 symbols (semantic 1, token 0)."
    assert go("index-similar", "--dir", "shapes") == ([line], None)
    assert json.loads("\n".join(go("index-similar", "--dir", "shapes", "--json")[0]))["pairs"] == 1

    write_similar(reports / "shapes", SHAPE_PAIRS, built_at="2026-01-01T00:00:00Z")
    assert "HTTP 409" in go("index-similar", "--dir", "shapes")[1]
    last = go("index-code", "--dir", "shapes")[0][-1]
    assert last.startswith("No pairs of similar symbols: The pairs in the folder belong to the extraction of 2026-01")
    assert "HTTP 404" in go("index-similar")[1]


def test_scores_are_loaded_shown_and_sorted_by(run):
    go, reports = run
    write_index(reports / "shapes", SHAPES, SHAPE_CALLS)
    none = "No scores of functions: there were no files of them. code-index\\run_scores.ps1 writes them, "
    none += "`cli.py index-metrics` loads them."
    assert go("index-code", "--dir", "shapes")[0][-1].startswith("No pairs")
    assert go("symbols", "--sort", "mi") == ([f"{HEAD}: 0 of 0 symbols", none], None)
    write_metrics(reports / "shapes", SHAPE_SCORES)
    assert go("index-metrics", "--dir", "shapes") == ([f"{HEAD}: Scores of 3 functions."], None)
    assert json.loads("\n".join(go("index-metrics", "--dir", "shapes", "--json")[0]))["symbols"] == 3
    assert "3 functions with scores" in go("indexes")[0][0]
    assert go("index-code", "--dir", "shapes")[0][-1] == "Scores of 3 functions."
    size = "[cognitive 4, cyclomatic 12, ploc 90, mi -12.3]"
    worst = go("symbols", "--sort", "mi", "--limit", "1")[0]
    assert worst[0] == f"{HEAD}: 1 of 3 symbols" and worst[1].endswith(f"  {size}")
    assert go("outline", "lib.rs")[0][2] == f"2-2  fn  size  {size}"
    # A tree stays as short as it was
    assert "cognitive" not in "".join(go("tree", "size")[0])
    assert "HTTP 404" in go("index-metrics")[1]


def test_similar_symbols_of_one(run):
    go, reports = run
    write_index(reports / "shapes", SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)
    go("index-code", "--dir", "shapes")
    assert go("similar", "size") == ([f"{HEAD}: 2 similar to fn {SIZE}", f"({cli.ALIKE})", *LIKE_SIZE], None)
    assert go("similar", "alone")[0] == [f"{HEAD}: 0 similar to fn scx-b::alone  {SRC}:4-4"]
    assert len(json.loads("\n".join(go("similar", "size", "--json")[0]))["similar"]) == 2
    # A name that fits several, as in `callers`
    lines, code = go("similar", "area")
    assert code == 1 and lines[1:] == [
        f"  fn       {A_AREA}  (2 similar, up to 0.90)",
        f"  fn       {B_AREA}  (2 similar, up to 1.00)",
    ]
    assert "HTTP 404" in go("similar", "nothing")[1]
    assert "without a symbol" in go("similar", "size", "--across")[1]


def test_similar_pairs(run):
    go, reports = run
    write_index(reports / "shapes", SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)
    go("index-code", "--dir", "shapes")
    first = ["1.00 token  12 lines  100% equal text", f"  fn  {SIZE}", f"  fn  {B_AREA}"]
    assert go("similar", "--across", "--min", "0.9") == ([f"{HEAD}: 1 of 1 pairs", f"({cli.ALIKE})", *first], None)
    assert go("similar", "--limit", "1")[0] == [f"{HEAD}: 1 of 3 pairs", f"({cli.ALIKE})", *first]
    assert go("similar", "--crate", "scx-b", "--kind", "semantic")[0][2] == "0.85 semantic  30 lines  95% equal text"
    assert len(json.loads("\n".join(go("similar", "--json")[0]))) == 3
    # Pairs, but none like this
    assert go("similar", "--crate", "scx-none") == ([f"{HEAD}: 0 of 0 pairs"], None)
    # No pairs at all in the index that answers
    go("index-code")
    assert go("similar")[0] == ["Index of an unknown commit, 3 hours old: 0 of 0 pairs", NO_PAIRS]
    assert go("similar", "alpha")[0][1:] == [NO_PAIRS]


def test_symbols_tree_and_outline_show_what_has_similar_ones(run, monkeypatch):
    go, reports = run
    write_index(reports / "shapes", SHAPES, SHAPE_CALLS, similar=SHAPE_PAIRS)
    go("index-code", "--dir", "shapes")
    marked = [
        f"fn       {x}  (2 similar, up to {score})" for x, score in ((A_AREA, "0.90"), (SIZE, "1.00"), (B_AREA, "1.00"))
    ]
    assert go("symbols", "--similar") == ([f"{HEAD}: 3 of 3 symbols", *marked], None)
    assert go("symbols", "area", "--similar", "--crate", "scx-b")[0][1:] == marked[2:]
    assert "--similar" in go("symbols")[1]
    outline = ["2-2  fn  size  (2 similar, up to 1.00)", "3-3  fn  area  (2 similar, up to 1.00)", "4-4  fn  alone"]
    assert go("outline", "lib.rs")[0][2:] == outline

    root = [f"{HEAD}. callers: 0 shown; callees: 0 shown", f"fn {SIZE}  (2 similar, up to 1.00)"]
    block = [f"similar to it ({cli.ALIKE}):", *(f"  {x}" for x in LIKE_SIZE)]
    assert go("tree", "size")[0] == root + block
    assert go("tree", "size", "--no-similar")[0] == root
    assert "similar" not in json.loads("\n".join(go("callers", "size", "--json")[0]))
    monkeypatch.setattr(code, "TREE_SIMILAR", 1)
    assert go("tree", "size")[0][-2:] == [block[1], "  … 1 more (limit): `cli.py similar` lists them"]


@pytest.fixture()
def two(run):
    go, reports = run
    write_index(reports / "new", NEW_SYMBOLS, NEW_CALLS, paths=(LIB, LIB_B), **NEW)
    write_index(reports / "old", OLD_SYMBOLS, OLD_CALLS, **OLD)
    go("index-code", "--dir", "new")
    return go, go("index-code", "--dir", "old")[0]


def test_the_commits_of_the_index(two):
    go, loaded = two
    assert loaded[-1].startswith("A newer commit is loaded, b2b2b2b2b2:")
    lines = [
        "b2b2b2b2b2  2026-12-31  7 symbols  0 similar pairs  index 3 hours old  The second  (answers without --commit)",
        "a1a1a1a1a1  2026-12-31  6 symbols  0 similar pairs  index 3 hours old  The first",
    ]
    assert go("indexes") == (lines, None)
    assert go("symbols", "gone")[0][0].startswith("Index of b2b2b2b2b2, 3 hours old: 0 of 0")
    assert go("symbols", "gone", "--commit", "a1a1")[0][0].startswith("Index of a1a1a1a1a1, 3 hours old: 1 of 1")
    assert go("callers", "same", "--commit", "a1a1")[0][1].startswith("  calls at 1  scx-a::m::left")
    assert "HTTP 404" in go("crates", "--commit", "dead")[1]
    assert go("drop-index", "a1a1")[0] == [f"Removed: {lines[1]}"]
    assert go("indexes")[0] == lines[:1]


def test_code_diff(two):
    go, _ = two
    assert go("code-diff") == (
        [
            "from a1a1a1a1a1  2026-12-31  The first",
            "to   b2b2b2b2b2  2026-12-31  The second",
            "In all: 2 added, 2 removed, 2 changed",
            "  core: 1 removed",
            "  scx-a: 1 added, 1 removed, 2 changed",
            "  scx-b: 1 added",
        ],
        None,
    )
    assert go("code-diff", "--crate", "scx-a")[0] == [
        "Index of b2b2b2b2b2, 3 hours old: 4 of 4 changes",
        f"added    fn       scx-a::m::fresh  {LIB}:2-2",
        f"changed  fn       scx-a::m::sig  {LIB}:5-5  fn sig(x: u8)",
        "  was: fn sig()",
        f"removed  fn       scx-a::m::gone  {LIB}:5-5",
        f"changed  fn       scx-a::m::text  {LIB}:20-25",
    ]
    assert go("code-diff", "--symbol", "same")[0] == [
        f"same text: fn scx-a::m::same  {LIB}:3-3",
        f"  + caller  fn scx-a::m::fresh  {LIB}:2-2",
        f"  - caller  fn scx-a::m::left  {LIB}:6-6",
        "  - callee  fn core::old  [std]",
    ]
    assert json.loads("\n".join(go("code-diff", "--json")[0]))["counts"]["added"] == 2


def test_since_marks_the_lines(two):
    go, _ = two
    since = ("--since", "a1a1")
    assert go("symbols", "fresh", *since)[0][1].endswith("  (added)")
    assert go("tree", "same", *since)[0][1].endswith("  (added)")
    assert go("crates", *since)[0][1].endswith("  (1 added, 1 removed, 2 changed)")
    assert go("files", "scx-b", *since)[0][1].endswith("  (1 added)")
    lines, _ = go("outline", LIB, *since)
    assert "20-25  fn  text  (changed)" in lines
    assert lines[-2:] == ["Gone since a1a1:", f"  fn  scx-a::m::gone  {LIB}:5-5"]


def test_tree_has_the_callers_above_and_the_callees_below(run):
    go, _ = run
    go("index-code")
    assert go("tree", "beta")[0] == [
        "Index of an unknown commit, 3 hours old. callers: 3 shown; callees: 0 shown",
        f"  calls x2 at 3  {ALPHA}",
        f"    implementation_of at 21  {AREA}",
        f"  calls at 21  {THING_AREA}",
        f"fn {BETA}",
    ]
    assert go("tree", "alpha", "--down", "1", "--limit", "3")[0] == [
        "Index of an unknown commit, 3 hours old. callers: 0 shown; callees: 3 shown, 3 more",
        f"fn {ALPHA}",
        f"  calls x2 at 3  {BETA}",
        f"  uses x2 at 1  scx-a::scx_a::Thing  {SRC}:13-15  pub struct Thing  (+1 more: depth)",
        f"  uses at 5  scx-a::scx_a::Kind  {SRC}:16-16  pub enum Kind",
        "  … 2 more callees (limit)",
    ]
    assert go("tree", "alpha", "--kinds", "calls")[0][2:] == [f"  calls x2 at 3  {BETA}", f"  calls at 4  {PUSH}"]
    data = json.loads("\n".join(go("tree", "beta", "--json")[0]))
    assert [x["n"] for x in data["up"]] == [0, 8, 7]


def test_callers_and_callees(run):
    go, _ = run
    go("index-code")
    assert go("callers", "scx_a::beta")[0] == [
        "Index of an unknown commit, 3 hours old. callers: 2 shown, 1 more",
        f"  calls x2 at 3  {ALPHA}",
        f"  calls at 21  {THING_AREA}  (+1 more: depth)",
        f"fn {BETA}",
    ]
    assert go("callees", "Shape::area")[0] == [
        "Index of an unknown commit, 3 hours old. callees: 1 shown, 1 more",
        f"fn {AREA}",
        f"  implemented_by at 21  {THING_AREA}  (+1 more: depth)",
    ]


def test_outside_symbols_are_marked_by_their_origin_or_left_out(run):
    go, reports = run
    origins = ("std", "crate", "generated")
    outside = [{"id": f"x::{o}_fn", "external": True, "origin": o} for o in origins]
    edges = [[0, n, "calls", 1, n] for n in (1, 2, 3)] + [[1, 0, "calls", 1, 1]]
    write_index(reports / "outside", [{"id": "scx-a::root"}, *outside], edges)
    go("index-code", "--dir", "outside")
    assert go("callees", "root")[0][2:] == [f"  calls at {i + 1}  x::{o}_fn  [{o}]" for i, o in enumerate(origins)]
    assert go("callers", "root")[0][1].startswith("  calls at 1  x::std_fn  [std]")
    for command in ("tree", "callers", "callees"):
        lines, code = go(command, "root", "--no-external")
        assert code is None and lines[1:] == [f"fn scx-a::root  {SRC}:1-1"], command
        assert "more" not in lines[0]


def test_a_name_that_fits_several_symbols_ends_with_the_candidates(run):
    go, _ = run
    go("index-code")
    lines, code = go("tree", "area")
    assert code == 1
    assert lines == [
        "2 symbols fit 'area'. Name one by its id, or by more of the end of it.",
        f"  fn       {AREA}",
        f"  fn       {THING_AREA}",
    ]
    lines, code = go("callers", "area", "--json")
    assert (code, len(json.loads("\n".join(lines))["candidates"])) == (1, 2)
    assert "HTTP 404" in go("callees", "nothing")[1]


def test_the_age_of_an_index():
    # A time that is long past, one that is to come (two clocks), and none
    assert cli._age("2020-01-01T00:00:00Z").endswith(" days old")
    assert cli._age("2999-01-01T00:00:00Z") == "just built"
    assert cli._age("") == "of unknown age"
