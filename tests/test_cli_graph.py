"""The graph commands of the CLI, run against the tracker of the tests."""

import importlib.util
from pathlib import Path

import pytest

from tests.test_graph import A, B, world
from tests.test_workflow import new

CLI = Path(__file__).resolve().parent.parent / "cli.py"
pytestmark = pytest.mark.skipif(not CLI.is_file(), reason="the image has no cli.py")
if CLI.is_file():
    spec = importlib.util.spec_from_file_location("cli_graph", CLI)
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)


@pytest.fixture()
def run(client, monkeypatch, capsys):
    """Runs `cli.py ARGS` with the tracker of the test in place of the one on the network."""
    c, _, _ = client

    def req(base, method, path, body=None):
        r = c.request(method, path, json=body)
        if r.status_code >= 400:
            raise SystemExit(f"HTTP {r.status_code} {method} {path}: {r.text}")
        return r.json() if r.content else None

    monkeypatch.setattr(cli, "_req", req)

    def go(*argv: str) -> list[str]:
        monkeypatch.setattr("sys.argv", ["cli.py", *argv])
        cli.main()
        return capsys.readouterr().out.splitlines()

    return c, go


def test_neighbors_names_what_is_one_step_away(run):
    c, go = run
    w = world(c)
    assert go("neighbors", w["one"]) == [
        f"{w['one']} [open | medium | heat 58] Ends are swapped",
        f"  depends_on   <- {w['two']} [open | medium | heat 24 | blocked] The same loop twice  (fix first)",
        "  fixes        <- PR2560 [OPEN] Fix the ends",
        "  in_crate     -> crate:scx-make (4 connections)",
        f"  touches      -> file:{A} (4 connections)  (42-60)",
    ]
    assert go("neighbors", A, "--kind", "changes,in_crate") == [
        f"file:{A} (4 connections)",
        "  changes      <- PR2560 [OPEN] Fix the ends",
        "  in_crate     -> crate:scx-make (4 connections)",
    ]


def test_graph_shows_what_is_around_a_node(run):
    c, go = run
    w = world(c)
    # Each node stands once, under the nearer node that leads to it
    assert go("graph", w["two"], "--depth", "2", "--types", "finding,file,pr") == [
        f"{w['two']} [open | medium | heat 24 | blocked] The same loop twice",
        f"  depends_on -> {w['one']} [open | medium | heat 58] Ends are swapped  (fix first)",
        f"  touches -> file:{A} (4 connections)  (10-20 walk)",
        f"  touches -> file:{B} (3 connections)",
        "    changes <- PR2600 [OPEN] Move the rails",
        "  waits_for -> PR2560 [OPEN] Fix the ends",
        "Also connected to each other:",
        # One, its file and its pull request are all one step away, and connected to each other
        f"  {w['one']} touches -> file:{A}  (42-60)",
        f"  PR2560 changes -> file:{A}",
        f"  PR2560 fixes -> {w['one']}",
    ]
    whole = go("graph")
    assert whole[0] == "The map: 7 nodes (2 crate, 1 file, 3 finding, 1 pr) and 10 edges."
    assert "  crate:scx-make (4 connections)" in whole
    assert f"  {w['two']} [open | medium | heat 24 | blocked] The same loop twice (5 connections)" in whole
    cut = go("graph", "--types", "finding", "--limit", "2")
    assert cut[:2] == [
        "The map: 2 nodes (2 finding) and 0 edges.",
        "There is more: it was cut off at the limit (--limit).",
    ]
    alone = new(c, "Nothing to do with the rest")
    assert go("graph", f"F{alone['id']}")[1] == "  No connections."


def test_path_and_find_node(run):
    c, go = run
    w = world(c)
    assert go("path", w["two"], "PR2600") == [
        f"{w['two']} [open | medium | heat 24 | blocked] The same loop twice",
        "    -touches->",
        f"file:{B} (3 connections)",
        "    <-changes-",
        "PR2600 [OPEN] Move the rails",
    ]
    assert go("path", w["one"], w["far"])[0].startswith(f"No way from {w['one']} to {w['far']}.")
    assert go("find-node", "rails") == ["PR2600 [OPEN] Move the rails"]
    assert go("find-node", "nothing like it") == ["Nothing found."]
    with pytest.raises(SystemExit, match="No node 'F999'"):
        go("neighbors", "F999")
