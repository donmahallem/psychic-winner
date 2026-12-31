"""What the CLI decides itself: whether a closed PR is on `main`, and how arguments are read."""

import importlib.util
from pathlib import Path

import pytest

CLI = Path(__file__).resolve().parent.parent / "cli.py"
pytestmark = pytest.mark.skipif(not CLI.is_file(), reason="the image has no cli.py")
if CLI.is_file():
    spec = importlib.util.spec_from_file_location("cli", CLI)
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)

SHA = "cafe8b1dce3ac2831c039d2e5e9373a6027fd82f"
OTHER = "060e1ef338"


def pr(*comments, state="CLOSED", commits=("scx-num: a", "scx-num: b"), title="scx-num: the PR"):
    return {
        "state": state,
        "title": title,
        "comments": {"nodes": [{"author": {"login": who}, "body": text} for who, text in comments]},
        "commits": {"nodes": [{"commit": {"message": f"{m}\n\nbody", "parents": {"totalCount": 1}}} for m in commits]},
    }


def landed(p, on_main=(SHA, OTHER), subjects=None):
    full = lambda s: next((m for m in on_main if m.startswith(s)), "")  # noqa: E731
    return cli.landed_commit(p, {"brett19"}, subjects or {}, full)


def test_a_hash_the_maintainer_names_on_main():
    assert landed(pr(("brett19", f"This is on main now, as {SHA}, as your two commits."))) == SHA
    assert landed(pr(("brett19", f"This is on `main` now, as {SHA[:10]}. Thank you."))) == SHA


def test_a_hash_that_says_something_else_is_not_taken():
    assert landed(pr(("brett19", f"Your base {OTHER} is old. Closing."))) == ""
    assert landed(pr(("brett19", f"Rebased from {OTHER}. This is on main now, as {SHA}."))) == SHA
    assert landed(pr(("someone", f"This is on main now, as {SHA}."))) == ""
    assert landed(pr(("brett19", f"This is on main now, as {SHA}.")), on_main=()) == ""
    assert landed(pr(("brett19", f"This is on main now, as {SHA}."), state="OPEN")) == ""


def test_without_a_hash_the_commits_are_looked_for():
    said = ("brett19", "This is on main now, as your commit under your name. Thank you!")
    assert landed(pr(said), subjects={"scx-num: a": "a1", "scx-num: b": "b1"}) == "b1"
    assert landed(pr(said), subjects={"scx-num: a": "a1"}) == "a1"
    assert landed(pr(said), subjects={"scx-num: the PR": "t1"}) == "t1"
    assert landed(pr(said), subjects={"scx-num: c": "c1"}) == ""
    # Closed without a word about main: the same titles may be there from another PR.
    assert landed(pr(("brett19", "Closing this.")), subjects={"scx-num: b": "b1"}) == ""


def test_text_arguments(tmp_path):
    f = tmp_path / "t.md"
    f.write_text("über\nzwei", encoding="utf-8")
    assert cli._text(f"@{f}") == "über\nzwei"
    assert cli._text("@@brett") == "@brett"
    assert (cli._text("plain"), cli._text(""), cli._text(None)) == ("plain", "", None)
    with pytest.raises(SystemExit):
        cli._text(f"@{tmp_path / 'none.md'}")


def test_auto_done_is_refused(monkeypatch):
    monkeypatch.setattr("sys.argv", ["cli.py", "--url", "http://127.0.0.1:9", "sync-github", "--auto-done"])
    with pytest.raises(SystemExit, match="does not mean"):
        cli.main()
