"""The symbols of scx and how they refer to each other, to walk call trees without reading files.

    POST /api/code/index                loads the files that the tool `code-index` wrote
    GET  /api/code/index                the index in use, the load that runs, and one that failed
    GET  /api/code/symbols?q=close end  symbols by the words of their id, or by a part of it
    GET  /api/code/symbol?id=close_end  one symbol
    GET  /api/code/tree?id=close_end    what refers to it and what it refers to, some steps far
    GET  /api/code/crates               the crates
    GET  /api/code/files?crate=scx-num  the files of a crate
    GET  /api/code/outline?file=grid.rs every symbol of a file
    POST /api/code/similar              loads the pairs of similar symbols into the index in use
    GET  /api/code/similar?id=close_end the symbols that are like one; without `id` the pairs
    POST /api/code/metrics              loads the scores of functions into the index in use
    GET  /api/code/diff                 how many symbols changed between two commits
    GET  /api/code/diff/symbols         which, and /api/code/diff/symbol?id= what changed around one
    DELETE /api/code/index?commit=      removes the index of a commit

There is one index for each of the newest few commits (`KEEP`). A new one is loaded beside them, row
by row, and is there in one transaction. Every address answers from the index of `commit=`, or from
that of the newest commit. `CODE_BROWSER.md` has the format of the files (section 5) and of the
answers (6).

The search reads no table: what it looks at stays in memory (`Kept`), about 50 MB for 100,000
symbols. A word such as `scx` is in the id of every symbol, and the page asks after each letter. The
few thousand pairs of similar symbols stay there too (`Pairs`), as every answer counts them, and the
scores of functions once somebody sorts by one. All are there for the newest commit and for at most
one other. What differs between two commits is
worked out once (`Diff`) and kept until one of the two indexes goes.

A load writes through the engine and never through a `Session`: `kept.py` drops what it keeps at
every commit of a session, and nothing it keeps depends on these tables.
"""

from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache
import hashlib
from itertools import batched
import json
from math import isfinite
import os
from pathlib import Path
import re
from sys import intern
import threading
from typing import Literal, NamedTuple

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel
from sqlalchemy import and_, case, delete, func, insert, literal, or_, select, union_all, update
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from . import main as core
from .db import get_db
from .models import CodeEdge, CodeFile, CodeIndex, CodeMetrics, CodeSimilar, CodeSymbol

router = APIRouter()

INDEX, FILE = CodeIndex.__table__, CodeFile.__table__
SYMBOL, EDGE = CodeSymbol.__table__, CodeEdge.__table__
SIMILAR, METRICS = CodeSimilar.__table__, CodeMetrics.__table__

FORMAT = 1
FILE_NAMES = ("meta.json", "files.jsonl", "symbols.jsonl", "edges.jsonl")
SIMILAR_NAMES = ("similar.json", "similar.jsonl")
METRICS_NAMES = ("metrics.json", "metrics.jsonl")
COUNTS = ("files", "symbols", "external_symbols", "edges")
SYMBOL_KINDS = frozenset("fn struct enum union trait type const static mod macro variant other".split())
EDGE_KINDS = ("calls", "uses", "implements")
# Where a symbol comes from: a file of the index, a derive or macro in a crate of scx, the standard
# library, or a registry crate. All but the first are external: no file, and never followed.
ORIGINS = ("scx", "generated", "std", "crate")
# The scans that find two symbols alike: by a model of what they do, or by runs of equal tokens
SIMILAR_KINDS = ("semantic", "token")
# The scores of a function, as the answers name them. Of `mi` the lowest is the worst.
SCORES = ("cognitive", "cyclomatic", "ploc", "mi")

CHANGES = ("added", "removed", "changed")

# Of how many commits the index stays
KEEP = max(1, int(os.environ.get("CODE_INDEX_KEEP") or 4))
# Between how many pairs of commits the differences stay in memory
KEEP_DIFFS = 6

# Rows in one transaction of a load, and roughly in one of the removal of an old index
BATCH = 5000
CLEAR = 20000
# The most symbols on one side of a tree
MAX_SIDE = 400
CANDIDATES = 20
# The most similar symbols of one symbol, asked for by themselves and beside its tree
MAX_SIMILAR = 100
TREE_SIMILAR = 25
# Callers that came, or went, and the same of callees
MAX_CAME = 100


# ─────────────────────────── reading the files ───────────────────────────


class BadIndex(ValueError):
    """The files are not an index that can be loaded."""


class OtherExtraction(BadIndex):
    """Pairs of similar symbols, or scores, name the symbols of another extraction than the index."""


def words_of(name: str) -> list[str]:
    """`close_end` as close, end; `BRepGraph` as b, rep, graph; `HTTPServer2D` as http, server2d."""
    spaced = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Z0-9])(?=[A-Z][a-z])", " ", name)
    return [w for w in re.split(r"[\W_]+", spaced.lower()) if w]


def id_sha(id: str) -> str:
    return hashlib.sha1(id.encode("utf-8")).hexdigest()


def _short(value: str | None, most: int) -> str:
    value = value or ""
    return value if len(value) <= most else value[: most - 1] + "…"


def _number(value, least: int = 0) -> int:
    if type(value) is not int or value < least:
        raise ValueError(f"{value!r} is not a number from {least} on")
    return value


def _share(value) -> float:
    if type(value) not in (int, float) or not 0 <= value <= 1:
        raise ValueError(f"{value!r} is not a number from 0 to 1")
    return float(value)


def read_meta(folder: Path, name: str = "meta.json", counts: tuple[str, ...] = COUNTS) -> dict:
    try:
        meta = json.loads((folder / name).read_text(encoding="utf-8"))
        if meta["format"] != FORMAT:
            raise BadIndex(f"{name} has format {meta['format']!r}, this tracker reads format {FORMAT}")
        for count in counts:
            _number(meta["counts"][count])
    except BadIndex:
        raise
    except KeyError as e:
        raise BadIndex(f"{name} has no {e}") from None
    except (OSError, TypeError, ValueError) as e:
        raise BadIndex(f"{name} cannot be read: {e}") from None
    return meta


def _built_at(meta: dict) -> str:
    return str(meta.get("built_at") or "")[:40]


def _rows(path: Path, make: Callable[[int, object], dict]) -> Iterator[dict]:
    """`make(number, content)` of every line. The file is never whole in memory."""
    with path.open(encoding="utf-8") as lines:
        for i, line in enumerate(lines):
            try:
                row = make(i, json.loads(line))
            except KeyError as e:
                raise BadIndex(f"{path.name}, line {i + 1}: no {e}") from None
            except (AttributeError, TypeError, ValueError) as e:
                raise BadIndex(f"{path.name}, line {i + 1}: {e}") from None
            yield row


def _insert(eng: Engine, index_id: int, table, rows: Iterable[dict], before: int) -> int:
    """Writes the rows in batches and notes how far the load is. Returns how many there were."""
    count = 0
    for batch in batched(rows, BATCH):
        with eng.begin() as conn:
            conn.execute(insert(table), list(batch))
            count += len(batch)
            conn.execute(update(INDEX).where(INDEX.c.id == index_id).values(rows_read=before + count))
    return count


def _read(eng: Engine, index_id: int, folder: Path, meta: dict) -> None:
    external = 0

    def file_row(i: int, r) -> dict:
        return {
            "index_id": index_id,
            "n": i,
            "path": r["path"],
            "crate": r["crate"],
            "blob_id": r["blob"],
            "line_count": _number(r["lines"]),
        }

    def symbol_row(i: int, r) -> dict:
        nonlocal external
        if r["n"] != i:
            raise ValueError(f"symbol {r['n']} stands where symbol {i} belongs")
        if r["kind"] not in SYMBOL_KINDS:
            raise ValueError(f"unknown kind of symbol {r['kind']!r}")
        # Files from before there was an `origin` do not say it
        origin = r.get("origin") or ("scx" if r.get("file") is not None else "crate")
        if origin not in ORIGINS:
            raise ValueError(f"unknown origin {origin!r}")
        outside = origin != "scx"
        if outside != bool(r.get("external")):
            raise ValueError(f"`external` does not fit the origin '{origin}'")
        external += outside
        if not outside and _number(r["file"]) >= files:
            raise ValueError(f"file {r['file']}, but files.jsonl has {files}")
        return {
            "index_id": index_id,
            "n": i,
            "id": r["id"],
            "id_sha": id_sha(r["id"]),
            "kind": r["kind"],
            "name": r["name"][:255],
            "crate": r["crate"],
            "owner": _short(r.get("owner"), 4000),
            "origin": origin,
            "external": outside,
            "file": None if outside else r["file"],
            "line": None if outside else _number(r["line"], 1),
            "start_line": None if outside else _number(r["start"], 1),
            "end_line": None if outside else _number(r["end"], 1),
            "text_hash": None if outside else r.get("hash"),
            "refs_in": _number(r.get("in", 0)),
            "refs_out": _number(r.get("out", 0)),
            "sig": _short(r.get("sig"), 4000),
            "doc": _short(r.get("doc"), 1000),
        }

    def edge_row(_: int, r) -> dict:
        src, dst, kind, times, line = r
        if max(_number(src), _number(dst)) >= symbols:
            raise ValueError(f"a relation of symbol {max(src, dst)}, but symbols.jsonl has {symbols}")
        if kind not in EDGE_KINDS:
            raise ValueError(f"unknown kind of relation {kind!r}")
        return {
            "index_id": index_id,
            "src": src,
            "dst": dst,
            "kind": kind,
            "times": _number(times, 1),
            "first_line": _number(line),
        }

    def same(name: str, found: int) -> None:
        if found != meta["counts"][name]:
            raise BadIndex(f"meta.json counts {meta['counts'][name]} {name}, the files have {found}")

    files = _insert(eng, index_id, FILE, _rows(folder / "files.jsonl", file_row), 0)
    same("files", files)
    symbols = _insert(eng, index_id, SYMBOL, _rows(folder / "symbols.jsonl", symbol_row), files)
    same("symbols", symbols - external)
    same("external_symbols", external)
    edges = _insert(eng, index_id, EDGE, _rows(folder / "edges.jsonl", edge_row), files + symbols)
    same("edges", edges)


def _same_extraction(meta: dict, built_at: str, what: str) -> None:
    if _built_at(meta) != built_at:
        raise OtherExtraction(
            f"The {what} in the folder belong to the extraction of {_built_at(meta) or 'an unknown time'}, "
            f"the index is that of {built_at or 'an unknown time'}."
        )


def _outside(eng: Engine, index_id: int, ns: Iterable[int]) -> dict[int, bool]:
    """Of these symbols those that the index has, and whether each is an outside one."""
    outside: dict[int, bool] = {}
    with eng.connect() as conn:
        for some in batched(ns, BATCH):
            found = select(SYMBOL.c.n, SYMBOL.c.external).where(SYMBOL.c.index_id == index_id, SYMBOL.c.n.in_(some))
            outside |= {n: external for n, external in conn.execute(found)}
    return outside


def _read_similar(eng: Engine, index_id: int, built_at: str, folder: Path) -> dict:
    """Puts the pairs of similar symbols in the place of those that the index has, or changes
    nothing and raises what is wrong. Returns what the index says about them from now on."""
    meta = read_meta(folder, "similar.json", ("pairs",))
    _same_extraction(meta, built_at, "pairs")
    have = set()

    def similar_row(_: int, r) -> dict:
        a, b, kind, score, lines, same = r
        if _number(a) >= _number(b):
            raise ValueError(f"symbol {a} does not come before symbol {b}")
        if kind not in SIMILAR_KINDS:
            raise ValueError(f"unknown kind of similarity {kind!r}")
        if (a, b, kind) in have:
            raise ValueError(f"symbols {a} and {b} have a {kind} line already")
        have.add((a, b, kind))
        return {
            "index_id": index_id,
            "a": a,
            "b": b,
            "kind": kind,
            "score": _share(score),
            "line_count": _number(lines),
            "same": _share(same),
        }

    rows = list(_rows(folder / "similar.jsonl", similar_row))
    if len(rows) != meta["counts"]["pairs"]:
        raise BadIndex(f"similar.json counts {meta['counts']['pairs']} pairs, similar.jsonl has {len(rows)} lines")
    named = sorted({n for a, b, _ in have for n in (a, b)})
    outside = _outside(eng, index_id, named)
    for i, r in enumerate(rows):
        for n in (r["a"], r["b"]):
            if outside.get(n, True):
                what = "has no file" if n in outside else "is not in the index"
                raise BadIndex(f"similar.jsonl, line {i + 1}: symbol {n} {what}")

    by_kind = Counter(kind for _, _, kind in have)
    reports = [r for r in meta.get("reports") or [] if isinstance(r, dict)]
    about = {
        "pairs": len({(a, b) for a, b, _ in have}),
        "symbols": len(named),
        "by_kind": {kind: by_kind[kind] for kind in SIMILAR_KINDS},
        "thresholds": meta.get("thresholds") or {},
        "reports": [{"kind": r.get("kind"), "detected_at": r.get("detected_at")} for r in reports],
        "made_at": meta.get("made_at"),
        "loaded_at": _utc(_now()),
    }
    with eng.begin() as conn:
        conn.execute(delete(SIMILAR).where(SIMILAR.c.index_id == index_id))
        for batch in batched(rows, BATCH):
            conn.execute(insert(SIMILAR), list(batch))
        noted = {"similar_json": json.dumps(about), "similar_note": ""}
        conn.execute(update(INDEX).where(INDEX.c.id == index_id).values(noted))
    return about


def _read_metrics(eng: Engine, index_id: int, built_at: str, folder: Path) -> dict:
    """Puts the scores of functions in the place of those that the index has, or changes nothing and
    raises what is wrong. Returns what the index says about them from now on."""
    meta = read_meta(folder, "metrics.json", ("symbols",))
    _same_extraction(meta, built_at, "scores")
    have = set()

    def metrics_row(_: int, r) -> dict:
        n, cognitive, cyclomatic, ploc, mi = r
        if _number(n) in have:
            raise ValueError(f"symbol {n} has a line already")
        if isinstance(mi, bool) or not isinstance(mi, int | float) or not isfinite(mi):
            raise ValueError(f"{mi!r} is not a number")
        have.add(n)
        counts = {"cognitive": _number(cognitive), "cyclomatic": _number(cyclomatic), "ploc": _number(ploc)}
        return {"index_id": index_id, "n": n, **counts, "mi": mi}

    rows = list(_rows(folder / "metrics.jsonl", metrics_row))
    if len(rows) != meta["counts"]["symbols"]:
        raise BadIndex(f"metrics.json counts {meta['counts']['symbols']} symbols, metrics.jsonl has {len(rows)} lines")
    outside = _outside(eng, index_id, sorted(have))
    for i, r in enumerate(rows):
        if outside.get(r["n"], True):
            what = "has no file" if r["n"] in outside else "is not in the index"
            raise BadIndex(f"metrics.jsonl, line {i + 1}: symbol {r['n']} {what}")

    about = {
        "symbols": len(rows),
        "functions": meta["counts"].get("functions"),
        "tool": str(meta.get("tool") or ""),
        "made_at": meta.get("made_at"),
        "loaded_at": _utc(_now()),
    }
    with eng.begin() as conn:
        conn.execute(delete(METRICS).where(METRICS.c.index_id == index_id))
        for batch in batched(rows, BATCH):
            conn.execute(insert(METRICS), list(batch))
        noted = {"metrics_json": json.dumps(about), "metrics_note": ""}
        conn.execute(update(INDEX).where(INDEX.c.id == index_id).values(noted))
    return about


def _read_beside(eng: Engine, index_id: int, built_at: str, folder: Path) -> None:
    """The pairs of similar symbols and the scores that lie in the folder of an index. It is of use
    without them, so whatever is wrong with them becomes a note."""
    for names, read, what, column, tool in (
        (SIMILAR_NAMES, _read_similar, "similar symbols", "similar_note", "run_similar.ps1"),
        (METRICS_NAMES, _read_metrics, "scores", "metrics_note", "run_scores.ps1"),
    ):
        if not any((folder / name).is_file() for name in names):
            continue
        try:
            read(eng, index_id, built_at, folder)
        except Exception as e:  # noqa: BLE001  (whatever it was, the note has to say so)
            note = _reason(e)
            if isinstance(e, OtherExtraction):
                note += f" Run code-index\\{tool}."
            print(f"[code] load {index_id}, no {what}: {note}", flush=True)
            with eng.begin() as conn:
                conn.execute(update(INDEX).where(INDEX.c.id == index_id).values({column: note}))


# ─────────────────────────── one load ───────────────────────────


def _now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def _reason(e: Exception) -> str:
    # The text of a database error repeats the statement with its rows. The cause is enough.
    text = f"{type(e.orig).__name__}: {e.orig}" if isinstance(e, DBAPIError) else str(e) or type(e).__name__
    return _short(text, 2000)


def begin(eng: Engine, folder_name: str, meta: dict) -> int:
    """The row of a new load. Returns its id."""
    tool = meta.get("index")
    with eng.begin() as conn:
        return conn.execute(
            insert(INDEX).values(
                state="loading",
                commit_sha=str(meta.get("commit") or "")[:64],
                commit_date=str(meta.get("commit_date") or "")[:40],
                commit_subject=_short(str(meta.get("commit_subject") or ""), 500),
                built_at=_built_at(meta),
                tool=str(tool.get("tool") or "")[:255] if isinstance(tool, dict) else "",
                folder=folder_name[:255],
                started_at=_now(),
                **{name: meta["counts"][name] for name in COUNTS},
                rows_read=0,
                error="",
                meta_json=json.dumps(meta, ensure_ascii=False),
                cleared=False,
            )
        ).inserted_primary_key[0]


def load(eng: Engine, index_id: int, folder: Path, meta: dict) -> bool:
    """Reads the files into the load that `begin` made, and puts it beside the other indexes, in the
    place of one of the same commit. If that fails, its row says why, its rows go, and the others
    stay as they were."""
    try:
        _clear_leftovers(eng)
        _read(eng, index_id, folder, meta)
        _read_beside(eng, index_id, _built_at(meta), folder)
        _make_ready(eng, index_id)
    except Exception as e:  # noqa: BLE001  (whatever it was, the row has to say so)
        print(f"[code] load {index_id} failed: {_reason(e)}", flush=True)
        with eng.begin() as conn:
            conn.execute(
                update(INDEX)
                .where(INDEX.c.id == index_id, INDEX.c.state == "loading")
                .values(state="failed", error=_reason(e), ended_at=_now())
            )
        _clear_leftovers(eng)
        return False
    for step, what in ((prepare, "the search is not prepared"), (_clear_leftovers, "the old index is not removed yet")):
        try:
            step(eng)
        except Exception as e:  # noqa: BLE001  (the new index is in use, and both are tried again when needed)
            print(f"[code] {what}: {_reason(e)}", flush=True)
    return True


class Loaded(NamedTuple):
    """An index that can be asked."""

    id: int
    commit_sha: str
    commit_date: str
    commit_subject: str
    built_at: str
    loaded_at: datetime
    similar_json: str
    metrics_json: str
    # The one that answers if no commit is named
    default: bool


def _seconds(time: str) -> float:
    try:
        then = datetime.fromisoformat(time)
    except ValueError:
        return float("-inf")
    return (then if then.tzinfo else then.replace(tzinfo=UTC)).timestamp()


def _loaded(db: Session | Connection) -> list[Loaded]:
    """The indexes that can be asked, that of the newest commit first. One that does not say when its
    commit was made counts as older than those that do."""
    rows = db.execute(select(*(INDEX.c[name] for name in Loaded._fields[:-1])).where(INDEX.c.state == "ready")).all()
    rows = sorted(rows, key=lambda r: (_seconds(r.commit_date), _seconds(r.built_at), r.id), reverse=True)
    return [Loaded(*r, default=i == 0) for i, r in enumerate(rows)]


def _make_ready(eng: Engine, index_id: int) -> None:
    """From now on the index answers. The one of the same commit goes, and the oldest above `KEEP`; the
    new one stays even if it is the oldest, as somebody just asked for it."""
    with eng.begin() as conn:
        done = conn.execute(
            update(INDEX)
            .where(INDEX.c.id == index_id, INDEX.c.state == "loading")
            .values(state="ready", loaded_at=_now())
        )
        if done.rowcount != 1:
            raise BadIndex("The load was given up by another start of the tracker")
        rows = _loaded(conn)
        commit = next(r.commit_sha for r in rows if r.id == index_id)
        gone = [r.id for r in rows if r.commit_sha == commit and r.id != index_id]
        gone += [r.id for r in rows if r.commit_sha != commit][KEEP - 1 :]
        conn.execute(update(INDEX).where(INDEX.c.id.in_(gone)).values(state="old"))


def _clear_leftovers(eng: Engine) -> None:
    """Removes the rows of every index that is no longer used, a part at a time."""
    with eng.connect() as conn:
        old = conn.scalars(select(INDEX.c.id).where(INDEX.c.state == "old")).all()
        failed = conn.scalars(select(INDEX.c.id).where(INDEX.c.state == "failed", INDEX.c.cleared.is_(False))).all()
    for index_id in old:
        _forget(index_id)
        with eng.begin() as conn:
            conn.execute(delete(INDEX).where(INDEX.c.id == index_id))
    for index_id in failed:
        _forget(index_id)
        for table, key in (
            (METRICS, METRICS.c.n),
            (SIMILAR, SIMILAR.c.a),
            (EDGE, EDGE.c.src),
            (SYMBOL, SYMBOL.c.n),
            (FILE, FILE.c.n),
        ):
            mine = table.c.index_id == index_id
            more = True
            while more:
                with eng.begin() as conn:
                    last = conn.scalar(select(key).where(mine).order_by(key).limit(1).offset(CLEAR))
                    more = last is not None
                    conn.execute(delete(table).where(mine, key <= last) if more else delete(table).where(mine))
        with eng.begin() as conn:
            conn.execute(update(INDEX).where(INDEX.c.id == index_id).values(cleared=True))


def stop_broken_loads(eng: Engine) -> None:
    """A load that a stop of the tracker cut off does not go on. Called when none can be running."""
    with eng.begin() as conn:
        conn.execute(
            update(INDEX)
            .where(INDEX.c.state == "loading")
            .values(state="failed", error="The tracker stopped while it was loading", ended_at=_now())
        )


# ─────────────────────────── the routes of the index ───────────────────────────

# Held while a load runs. The tracker is one process, so that is enough.
_busy = threading.Lock()
BUSY = "An index is being loaded, or one that was replaced is still being removed"


def _start(run: Callable[[], None]) -> None:
    threading.Thread(target=run, name="code-load", daemon=True).start()


class CodeIndexIn(BaseModel):
    dir: str = "code-index"


def _folder(name: str, needed: tuple[str, ...] = FILE_NAMES) -> Path:
    outside = HTTPException(422, f"'{name}' does not lie inside the folder of the reports")
    try:
        root = core.REPORTS_DIR.resolve()
        folder = (root / name).resolve()
        paths = {f: (folder / f).resolve() for f in (*FILE_NAMES, *SIMILAR_NAMES, *METRICS_NAMES)}
    except (OSError, RuntimeError, ValueError):
        raise outside from None
    if folder == root or not all(p.is_relative_to(root) for p in (folder, *paths.values())):
        raise outside
    if missing := [f for f in needed if not paths[f].is_file()]:
        tools = {SIMILAR_NAMES: "code-index\\run_similar.ps1", METRICS_NAMES: "code-index\\run_scores.ps1"}
        tool = tools.get(needed, "The tool `code-index`")
        raise HTTPException(404, f"'{name}' has no {', '.join(missing)}. {tool} writes them.")
    return folder


def _utc(t: datetime | None) -> str | None:
    return t.isoformat() + "Z" if t else None


def _index_out(r, default: bool) -> dict:
    return {
        "id": r.id,
        "commit": r.commit_sha,
        "commit_date": r.commit_date,
        "commit_subject": r.commit_subject,
        "default": default,
        "built_at": r.built_at,
        "loaded_at": _utc(r.loaded_at),
        "tool": r.tool,
        "counts": {name: getattr(r, name) for name in COUNTS},
        "similar": json.loads(r.similar_json) if r.similar_json else None,
        "similar_note": r.similar_note,
        "metrics": json.loads(r.metrics_json) if r.metrics_json else None,
        "metrics_note": r.metrics_note,
    }


def _failed_out(r) -> dict:
    return {
        "id": r.id,
        "commit": r.commit_sha,
        "started_at": _utc(r.started_at),
        "ended_at": _utc(r.ended_at),
        "error": r.error,
    }


def _loading_out(r) -> dict:
    of = {"files": r.files, "symbols": r.symbols + r.external_symbols, "edges": r.edges}
    read, left = {}, r.rows_read
    # The files are read one after the other, in this order
    for name, count in of.items():
        read[name] = min(left, count)
        left -= read[name]
    return {"id": r.id, "commit": r.commit_sha, "started_at": _utc(r.started_at), "read": read, "of": of}


@router.post("/api/code/index", status_code=202)
def load_index(payload: CodeIndexIn | None = None):
    """Starts to load the four files of a folder under the reports, and answers at once with the new
    load, in the form that `loading` has in `GET /api/code/index`, which says how far it is. Those
    that are there stay until the new one is complete. Then the one of the same commit goes, and the
    oldest if there are more than `CODE_INDEX_KEEP` (environment, 4). 409 if a load runs, 404 if a
    file is missing, 422 if the folder lies outside the reports or `meta.json` is not of format 1.

    The pairs of similar symbols are read with it if `similar.json` and `similar.jsonl` lie in the
    folder and belong to this extraction (`built_at`). If they cannot be read, the index is loaded
    without them, and its `similar_note` says why. The same goes for the scores of functions in
    `metrics.json` and `metrics.jsonl`, and for `metrics_note`."""
    name = (payload or CodeIndexIn()).dir
    folder = _folder(name)
    try:
        meta = read_meta(folder)
    except BadIndex as e:
        raise HTTPException(422, str(e)) from None
    if not _busy.acquire(blocking=False):
        raise HTTPException(409, BUSY)
    try:
        eng = core.engine
        stop_broken_loads(eng)
        index_id = begin(eng, name, meta)
        with eng.connect() as conn:
            row = _loading_out(conn.execute(select(INDEX).where(INDEX.c.id == index_id)).one())

        def run() -> None:
            try:
                load(eng, index_id, folder, meta)
            finally:
                _busy.release()

        _start(run)
    except BaseException:
        if _busy.locked():
            _busy.release()
        raise
    return row


@router.post("/api/code/similar")
def load_similar(response: Response, payload: CodeIndexIn | None = None, commit: str | None = None):
    """Reads `similar.json` and `similar.jsonl` of a folder under the reports into the index they belong
    to, in the place of the pairs it has, and answers what `GET /api/code/index` then has under its
    `similar`. For a new scan of duplicates without a new index. The index is that of `commit`, or
    without it the one whose `built_at` the files name; `X-Code-Commit` says which it was.

    404 without an index or without the files; 409 if they belong to another extraction than the
    index, or while an index loads; 422 if the folder lies outside the reports or a line does not
    fit. After an error the index has the pairs that it had."""
    return _load_beside(response, payload, commit, SIMILAR_NAMES, "pairs", _read_similar)


@router.post("/api/code/metrics")
def load_metrics(response: Response, payload: CodeIndexIn | None = None, commit: str | None = None):
    """Reads `metrics.json` and `metrics.jsonl` of a folder under the reports, the scores that
    rust-code-analysis gives to functions, into the index they belong to, in the place of those it
    has. Answers what `GET /api/code/index` then has under its `metrics`. An index needs none. Which
    index it is, and the errors, are as for `POST /api/code/similar`."""
    return _load_beside(response, payload, commit, METRICS_NAMES, "symbols", _read_metrics)


def _load_beside(
    response: Response,
    payload: CodeIndexIn | None,
    commit: str | None,
    names: tuple[str, str],
    counted: str,
    read: Callable[[Engine, int, str, Path], dict],
) -> dict:
    """Two files that belong to an index that is loaded: `names`, the first of which counts `counted`."""
    folder = _folder((payload or CodeIndexIn()).dir, names)
    if not _busy.acquire(blocking=False):
        raise HTTPException(409, BUSY)
    try:
        with core.engine.connect() as conn:
            rows = _loaded(conn)
        index = _choose(rows, commit)
        if not commit:
            built_at = _built_at(read_meta(folder, names[0], (counted,)))
            index = next((r for r in rows if r.built_at == built_at), index)
        about = read(core.engine, index.id, index.built_at, folder)
        _heads(response, index, about[counted])
        return about
    except OtherExtraction as e:
        what = "pairs" if names == SIMILAR_NAMES else "scores"
        ways = (
            f"`python cli.py index-code` loads the extraction in the folder, with its {what} if they are "
            "of the same one; code-index\\run_index.ps1 makes a new one."
        )
        raise HTTPException(409, f"{e} {ways}") from None
    except (OSError, TypeError, ValueError) as e:
        raise HTTPException(422, _reason(e)) from None
    finally:
        _busy.release()


@router.get("/api/code/index")
def index_state(db: Session = Depends(get_db)):
    """`indexes` are those that can be asked, that of the newest commit first; `current` is that first
    one, which answers if no commit is named. `similar` of an index says how many pairs of similar
    symbols it has and from which scans, and is null if it has none loaded; `similar_note` says why,
    and is empty if there were no files of them. `loading` is the load that runs: `read` of `of`
    lines are in (`symbols` there are those of scx and the outside ones together). `failed` is the
    last load that failed, if no index was loaded after it, with the reason in `error`. `current`,
    `loading` and `failed` are null if there is none."""

    def newest(state: str, after: int = 0):
        found = select(INDEX).where(INDEX.c.state == state, INDEX.c.id > after)
        return db.execute(found.order_by(INDEX.c.id.desc()).limit(1)).first()

    ready = _loaded(db)
    rows = {r.id: r for r in db.execute(select(INDEX).where(INDEX.c.id.in_([r.id for r in ready])))}
    indexes = [_index_out(rows[r.id], r.default) for r in ready]
    loading, failed = newest("loading"), newest("failed", after=max(rows, default=0))
    return {
        "current": indexes[0] if indexes else None,
        "loading": _loading_out(loading) if loading else None,
        "failed": _failed_out(failed) if failed else None,
        "indexes": indexes,
    }


@router.delete("/api/code/index")
def drop_index(commit: str = Query(min_length=1)):
    """Removes the index of a commit, with its pairs of similar symbols, and answers what it was. It
    answers nothing from then on; its rows go in the background. 409 while an index loads."""
    if not _busy.acquire(blocking=False):
        raise HTTPException(409, BUSY)
    try:
        eng = core.engine
        with eng.begin() as conn:
            index = _choose(_loaded(conn), commit)
            row = conn.execute(select(INDEX).where(INDEX.c.id == index.id)).one()
            conn.execute(update(INDEX).where(INDEX.c.id == index.id).values(state="old"))

        def run() -> None:
            try:
                _clear_leftovers(eng)
                prepare(eng)
            finally:
                _busy.release()

        _start(run)
    except BaseException:
        if _busy.locked():
            _busy.release()
        raise
    return _index_out(row, index.default)


# ─────────────────────────── what stays in memory ───────────────────────────


class Entry(NamedTuple):
    """What the search looks at in a symbol."""

    n: int
    id: str
    name: str
    kind: str
    crate: str
    origin: str
    # The id in lower case with `::` before it, so that every part of it begins after a `::`
    written: str
    # The words of the id, each with a space before it, those of the name last: from `name_at` on
    words: str
    name_at: int


@dataclass(frozen=True)
class Kept:
    # Those with a file first, the most referred to first
    entries: list[Entry]
    # Of each file, by its number: the symbols
    files: dict[int, list[int]]
    # Of each crate: how many symbols of each kind have a file, and where the others come from
    kinds: dict[str, Counter[str]]
    outside: dict[str, Counter[str]]


class Pair(NamedTuple):
    """Two similar symbols, whichever of the scans found them."""

    a: int
    b: int
    # One or two
    crates: frozenset[str]
    # What each scan that found the pair says, and the highest of it
    by: dict[str, float]
    score: float
    # Of the scan with the highest score
    lines: int
    same: float


@dataclass(frozen=True)
class Pairs:
    # Both: the most alike first
    pairs: list[Pair]
    # Of each symbol that has any, by its number
    of: dict[int, list[Pair]]


class Change(NamedTuple):
    """A symbol that is not the same in two indexes."""

    # One of `CHANGES`
    change: str
    # Its number in the newer index, or in the older one if it was removed
    n: int
    # Its number in the older one, if it changed
    was: int | None
    crate: str
    kind: str
    # Null for an outside symbol
    path: str | None


@dataclass(frozen=True)
class Diff:
    # By file and line, the outside ones last
    changes: list[Change]
    # Of the newer index: which symbols are `added` or `changed`
    of: dict[int, str]
    crates: dict[str, Counter[str]]
    files: dict[str, Counter[str]]


class _Shelf:
    """What was read of an index and stays in memory: of the default one, and of one other."""

    def __init__(self) -> None:
        self.held: dict[bool, tuple[tuple, object]] = {}
        self.lock = threading.Lock()

    def _find(self, key: tuple):
        return next((kept for at, kept in list(self.held.values()) if at == key), None)

    def get(self, index: Loaded, key: tuple, read: Callable[[], object]):
        if (kept := self._find(key)) is None:
            # Whoever comes while it is read waits for it
            with self.lock:
                if (kept := self._find(key)) is None:
                    self.held.pop(index.default, None)
                    kept = read()
                    self.held[index.default] = (key, kept)
        return kept

    def forget(self, index_id: int) -> None:
        with self.lock:
            self.held = {slot: x for slot, x in self.held.items() if x[0][0] != index_id}


_kept, _kept_pairs, _kept_scores = _Shelf(), _Shelf(), _Shelf()
_diffs: dict[tuple, Diff] = {}
_comparing = threading.Lock()


def _forget(index_id: int) -> None:
    """An index is gone, and with it what was kept of it."""
    _kept.forget(index_id)
    _kept_pairs.forget(index_id)
    _kept_scores.forget(index_id)
    with _comparing:
        for key in [k for k in _diffs if index_id in (k[0], k[2])]:
            del _diffs[key]


def _all(db: Session | Connection, index: Loaded) -> Kept:
    """The symbols of this index. The first call reads them all, the later ones have them at hand."""
    return _kept.get(index, (index.id, index.loaded_at), lambda: _read_all(db, index.id))


def _read_all(db: Session | Connection, index_id: int) -> Kept:
    kept = Kept([], defaultdict(list), defaultdict(Counter), defaultdict(Counter))
    # Most symbols share what stands before their name with others
    split = cache(lambda text: "".join(f" {w}" for w in words_of(text)))
    s = SYMBOL.c
    columns = (s.n, s.id, s.name, s.kind, s.crate, s.origin, s.external, s.refs_in, s.file)
    rows = list(db.execute(select(*columns).where(s.index_id == index_id)))
    rows.sort(key=lambda r: (r.external, -r.refs_in, r.n))
    for n, id, name, kind, crate, origin, external, _, file in rows:
        # The same few texts, a hundred thousand times
        kind, crate, origin = intern(kind), intern(crate), intern(origin)
        before, _, last = id.rpartition("::")
        path = split(before) + split(last.removeprefix(name))
        kept.entries.append(Entry(n, id, name, kind, crate, origin, "::" + id.lower(), path + split(name), len(path)))
        if external:
            kept.outside[crate][origin] += 1
        else:
            kept.kinds[crate][kind] += 1
            kept.files[file].append(n)
    return kept


def _pairs(db: Session | Connection, index: Loaded) -> Pairs:
    """The pairs of similar symbols of this index, kept like `_all`."""
    if not index.similar_json:
        return Pairs([], {})
    # The text says when they were loaded, so it differs after every load of new ones
    return _kept_pairs.get(index, (index.id, index.similar_json), lambda: _read_pairs(db, index.id))


def _ranks(db: Session | Connection, index: Loaded, score: str) -> dict[int, float]:
    """This score of every function that has any, by its number, such that the highest is the worst."""
    if not index.metrics_json:
        return {}

    def read() -> dict[str, dict[int, float]]:
        rows = db.execute(select(METRICS).where(METRICS.c.index_id == index.id)).all()
        return {s: {r.n: -r.mi if s == "mi" else getattr(r, s) for r in rows} for s in SCORES}

    return _kept_scores.get(index, (index.id, index.metrics_json), read)[score]


def _read_pairs(db: Session | Connection, index_id: int) -> Pairs:
    s, one, other = SIMILAR.c, SYMBOL.alias("one"), SYMBOL.alias("other")
    symbols = SIMILAR.join(one, and_(one.c.index_id == s.index_id, one.c.n == s.a)).join(
        other, and_(other.c.index_id == s.index_id, other.c.n == s.b)
    )
    stmt = select(SIMILAR, one.c.crate.label("crate_a"), other.c.crate.label("crate_b")).select_from(symbols)
    found = defaultdict(list)
    for r in db.execute(stmt.where(s.index_id == index_id)):
        found[r.a, r.b].append(r)
    pairs = []
    for (a, b), rows in found.items():
        rows.sort(key=lambda r: r.kind)
        # Of two equal scores the first counts, which is `semantic`
        best = max(rows, key=lambda r: r.score)
        crates = frozenset((best.crate_a, best.crate_b))
        pairs.append(Pair(a, b, crates, {r.kind: r.score for r in rows}, best.score, best.line_count, best.same))
    pairs.sort(key=lambda p: (-p.score, -p.same, p.a, p.b))
    of = defaultdict(list)
    for p in pairs:
        of[p.a].append(p)
        of[p.b].append(p)
    return Pairs(pairs, dict(of))


def _diff(db: Session, old: Loaded, new: Loaded) -> Diff:
    """What differs between two indexes. The first call compares them, the later ones have it at hand."""
    key = (old.id, old.loaded_at, new.id, new.loaded_at)
    if (kept := _diffs.get(key)) is None:
        with _comparing:
            if (kept := _diffs.get(key)) is None:
                kept = _compare(db, old.id, new.id)
                while len(_diffs) >= KEEP_DIFFS:
                    del _diffs[next(iter(_diffs))]
                _diffs[key] = kept
    return kept


def _compare(db: Session, old: int, new: int) -> Diff:
    """A symbol is the same one if its id is. It changed if its text did, which says nothing of a module:
    its text is that of all it holds. Outside symbols have no text."""

    def read(index_id: int, other_id: int, changed: bool) -> list:
        a, b, file = SYMBOL.alias("a"), SYMBOL.alias("b"), FILE.alias("f")
        joined = a.outerjoin(b, and_(b.c.index_id == other_id, b.c.id_sha == a.c.id_sha)).outerjoin(
            file, and_(file.c.index_id == a.c.index_id, file.c.n == a.c.file)
        )
        differs = and_(a.c.kind != "mod", a.c.external.is_(False), a.c.text_hash != b.c.text_hash)
        columns = (a.c.n, b.c.n.label("was"), a.c.crate, a.c.kind, a.c.start_line, file.c.path)
        stmt = select(*columns).select_from(joined).where(a.c.index_id == index_id)
        return db.execute(stmt.where(or_(b.c.n.is_(None), differs) if changed else b.c.n.is_(None))).all()

    rows = [("changed" if r.was is not None else "added", r) for r in read(new, old, True)]
    rows += [("removed", r) for r in read(old, new, False)]
    rows.sort(key=lambda x: (x[1].path is None, x[1].path or x[1].crate, x[1].start_line or 0, x[0], x[1].n))
    diff = Diff([], {}, defaultdict(Counter), defaultdict(Counter))
    for change, r in rows:
        diff.changes.append(Change(change, r.n, r.was, intern(r.crate), intern(r.kind), r.path))
        diff.crates[r.crate][change] += 1
        if r.path is not None:
            diff.files[r.path][change] += 1
        if change != "removed":
            diff.of[r.n] = change
    return diff


def prepare(eng: Engine) -> None:
    """Reads what the search needs, so that the first question does not have to wait for it."""
    with eng.connect() as conn:
        if rows := _loaded(conn):
            _all(conn, rows[0])
            _pairs(conn, rows[0])


def prepare_soon(eng: Engine) -> None:
    """`prepare` in the background, for the start of the tracker."""
    with eng.connect() as conn:
        rows = _loaded(conn)
    if rows:
        _start(lambda: prepare(eng))


# ─────────────────────────── which commit ───────────────────────────


def _choose(rows: list[Loaded], commit: str | None) -> Loaded:
    """The index of a commit, by its sha or the beginning of it; that of the newest one without."""
    if not rows:
        raise HTTPException(404, "No code index is loaded yet: `python cli.py index-code` loads one")
    wanted = (commit or "latest").strip().lower()
    if wanted == "latest":
        return rows[0]
    if len(wanted) < 4:
        raise HTTPException(422, "Name a commit by at least the first 4 characters of its sha, or say `latest`")
    fits = [r for r in rows if r.commit_sha.lower().startswith(wanted)]
    if len(fits) == 1:
        return fits[0]
    there = ", ".join(r.commit_sha[:12] or "one without a sha" for r in fits or rows)
    if fits:
        raise HTTPException(409, f"'{commit}' fits several commits: {there}")
    raise HTTPException(404, f"No code index of commit '{commit}'. There are: {there}")


def _asked(
    commit: str | None = Query(
        default=None,
        description="Answer from the index of this commit: its sha, the first 4 characters or more, or `latest`, "
        "which is also the default: the newest commit that is loaded",
    ),
    db: Session = Depends(get_db),
) -> Loaded:
    return _choose(_loaded(db), commit)


def _compared(
    since: str | None = Query(
        default=None,
        description="Mark what is different from this commit, named like `commit`: a symbol gets `change` "
        "(`added`, `changed` or empty)",
    ),
    index: Loaded = Depends(_asked),
    db: Session = Depends(get_db),
) -> Diff | None:
    return _diff(db, _choose(_loaded(db), since), index) if since else None


def _mark(diff: Diff | None, symbols: Iterable[dict]) -> None:
    """Says of each symbol what became of it, if the question names a commit to compare with."""
    if diff:
        for s in symbols:
            s["change"] = diff.of.get(s["n"], "")


def _changes(counts: Counter[str] | None) -> dict[str, int]:
    return {change: (counts or {}).get(change, 0) for change in CHANGES}


# ─────────────────────────── symbols ───────────────────────────


def _about(index: Loaded) -> dict:
    return {"commit": index.commit_sha, "built_at": index.built_at}


def _heads(response: Response, index: Loaded, total: int) -> None:
    """The headers of a list: how long it is in all, and which index answered."""
    response.headers["X-Total-Count"] = str(total)
    response.headers["X-Code-Commit"] = index.commit_sha
    response.headers["X-Code-Built-At"] = index.built_at


def _symbols(db: Session, index, ns: Iterable[int]) -> dict[int, dict]:
    """The symbols with these numbers as the answers show them. `owner` is there only if it has one,
    `similar` is how many symbols are like it, and `similar_score` the score of the most alike of
    them, from 0 to 1: it is there only if there is one. So are the `metrics` of a function."""
    similar = _pairs(db, index).of
    rows = db.execute(
        select(SYMBOL, FILE.c.path, *(METRICS.c[s] for s in SCORES))
        .outerjoin(FILE, and_(FILE.c.index_id == SYMBOL.c.index_id, FILE.c.n == SYMBOL.c.file))
        .outerjoin(METRICS, and_(METRICS.c.index_id == SYMBOL.c.index_id, METRICS.c.n == SYMBOL.c.n))
        .where(SYMBOL.c.index_id == index.id, SYMBOL.c.n.in_(list(ns)))
    )
    return {
        r.n: {
            "n": r.n,
            "id": r.id,
            "kind": r.kind,
            "name": r.name,
            "crate": r.crate,
            **({"owner": r.owner} if r.owner else {}),
            "origin": r.origin,
            "external": bool(r.external),
            "path": r.path,
            "line": r.line,
            "start": r.start_line,
            "end": r.end_line,
            "sig": r.sig,
            "doc": r.doc,
            "in": r.refs_in,
            "out": r.refs_out,
            "similar": len(alike := similar.get(r.n, ())),
            # The most alike comes first
            **({"similar_score": alike[0].score} if alike else {}),
            **({"metrics": {s: getattr(r, s) for s in SCORES}} if r.cognitive is not None else {}),
        }
        for r in rows
    }


def _named(db: Session, index, raw: str) -> dict:
    """The symbol that `raw` names: a whole id, its number, its name, or the end of its id."""
    index_id, raw = index.id, raw.strip()
    if re.fullmatch(r"[0-9]{1,9}", raw):
        ns = [int(raw)]
    else:
        same_sha = db.execute(
            select(SYMBOL.c.n, SYMBOL.c.id).where(SYMBOL.c.index_id == index_id, SYMBOL.c.id_sha == id_sha(raw))
        )
        ns = [r.n for r in same_sha if r.id == raw]
        if not ns:
            tail = raw.strip(":")
            last = tail.rsplit("::", 1)[-1]
            # What follows the name in an id is there to make the id unique
            names = [last, *re.findall(r"^\w+", last)]
            rows = db.execute(
                select(SYMBOL.c.n, SYMBOL.c.id, SYMBOL.c.name)
                .where(SYMBOL.c.index_id == index_id, SYMBOL.c.name.in_(names))
                .order_by(*_search_order(tail))
            )
            ns = [r.n for r in rows if tail in (r.id, r.name) or r.id.endswith("::" + tail)]
    found = _symbols(db, index, ns[:CANDIDATES])
    if not found:
        raise HTTPException(404, f"No symbol '{raw}' in the code index. `cli.py symbols WORDS` finds one by words.")
    if len(ns) > 1:
        message = f"{len(ns)} symbols fit '{raw}'. Name one by its id, or by more of the end of it."
        if len(ns) > CANDIDATES:
            message += f" Here are the first {CANDIDATES}."
        raise HTTPException(409, {"message": message, "candidates": [found[n] for n in ns[:CANDIDATES]]})
    return found[ns[0]]


def _search_order(name: str) -> tuple:
    """The symbol of exactly this name first, scx before outside, the most referred to first."""
    exact_first = case((SYMBOL.c.name == name, 0), else_=1)
    return exact_first, SYMBOL.c.external, SYMBOL.c.refs_in.desc(), SYMBOL.c.n


def _split(q: str) -> list[str]:
    """The parts of a question: split at white space, but not inside `<…>`, so that the pasted
    `scx-a::<Thing as Shape>::area` stays one part."""
    parts, depth, before = [""], 0, ""
    for c in q:
        if c.isspace() and depth == 0:
            parts.append("")
        else:
            parts[-1] += c
        if c == "<":
            depth += 1
        elif c == ">" and before != "-":
            depth = max(depth - 1, 0)
        before = c
    # A `<` that nothing closes is no bracket
    return [p for p in parts if p] if depth == 0 else q.split()


def _search(entries: list[Entry], q: str) -> list[Entry]:
    """The symbols that `q` finds, best first. `entries` are in the order for equally good ones."""
    q = q.strip()
    if not q:
        return entries
    written, words = [], []
    for part in _split(q):
        if "::" in part or "-" in part:
            # Of a pasted `::Point3` the front is no part of any id
            written.append("::" + (part.lstrip(":") or "::").lower())
        else:
            words += [f" {w}" for w in words_of(part)]
    if not written and not words:
        return []
    hits = entries
    for part in written:
        hits = [e for e in hits if part in e.written]
    for w in dict.fromkeys(words):
        hits = [e for e in hits if w in e.words]
    exact = sorted((e for e in hits if q in (e.id, e.name)), key=lambda e: e.id != q)
    in_name = hits if words else []
    for w in dict.fromkeys(words):
        in_name = [e for e in in_name if e.words.find(w, e.name_at) >= 0]
    # Each one stands where it came first
    return list({e.n: e for group in (exact, in_name, hits) for e in group}.values())


@router.get("/api/code/symbols")
def symbols(
    response: Response,
    q: str = "",
    kind: str | None = None,
    crate: str | None = None,
    external: bool | None = None,
    origin: str | None = None,
    similar: bool = False,
    sort: Literal["cognitive", "cyclomatic", "ploc", "mi"] | None = None,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    index: Loaded = Depends(_asked),
    diff: Diff | None = Depends(_compared),
    db: Session = Depends(get_db),
):
    """Symbols by their id. `q` is split at white space into parts, and a symbol has to fit them all:

    - A part with `::` or `-` is looked for as it is written, large or small letters alike, at the
      start of the id or right after a `::`: `scx-num`, `vector3d::Point3`, or a whole id.
    - Any other part is split into words, and each has to be the beginning of a word of the id
      (crate, modules, owner, name): `clo end` finds `close_end` and `EndClosure`, `num point3`
      finds `scx-num::vector3d::Point3`.

    The symbol whose id is exactly `q` comes first, then those whose name is, then those with all
    the words in the name alone. Among equals those with a file come before outside ones, and the
    most referred to first. Without `q`: all that pass the filters.

    `kind`, `crate` and `origin` take several values with commas. `origin` is `scx`, `generated`
    (written by a derive or a macro in a crate of scx), `std` or `crate` (from a registry);
    `external=false` leaves all but `scx` out. `similar=1` leaves only those that have a similar
    symbol; the field `similar` says how many, `similar_score` how alike the nearest is. `sort` names
    a score of functions and leaves only the symbols that have `metrics`, the worst first: the highest,
    and for `mi` the lowest. The header `X-Total-Count` says how many pass the filters in all,
    `X-Code-Commit` and `X-Code-Built-At` which index answered."""
    hits = _search(_all(db, index).entries, q)
    if kinds := set(core._csv(kind)):
        hits = [e for e in hits if e.kind in kinds]
    if crates := set(core._csv(crate)):
        hits = [e for e in hits if e.crate in crates]
    if origins := set(core._csv(origin)):
        hits = [e for e in hits if e.origin in origins]
    if external is not None:
        hits = [e for e in hits if (e.origin != "scx") == external]
    if similar:
        alike = _pairs(db, index).of
        hits = [e for e in hits if e.n in alike]
    if sort:
        rank = _ranks(db, index, sort)
        # Equal ones stay in the order in which they were found
        hits = sorted((e for e in hits if e.n in rank), key=lambda e: -rank[e.n])
    ns = [e.n for e in hits[offset : offset + limit]]
    found = _symbols(db, index, ns)
    _mark(diff, found.values())
    _heads(response, index, len(hits))
    return [found[n] for n in ns]


@router.get("/api/code/symbol")
def symbol(id: str = Query(min_length=1), index: Loaded = Depends(_asked), db: Session = Depends(get_db)):
    """One symbol. `id` is its whole id, its number `n`, its name or the end of its id
    (`ends::close_end`); 409 with up to 20 `candidates` if that fits several. `relations` counts what
    leads in and out by kind, as the index holds it: `implements` leads from a method to the method
    of the trait, and from a type to the trait. `in` and `out` leave `implements` out."""
    me = _named(db, index, id)
    relations = {}
    for side, column in (("in", EDGE.c.dst), ("out", EDGE.c.src)):
        rows = db.execute(
            select(EDGE.c.kind, func.count())
            .where(EDGE.c.index_id == index.id, column == me["n"])
            .group_by(EDGE.c.kind)
        ).all()
        relations[side] = dict.fromkeys(EDGE_KINDS, 0) | {kind: count for kind, count in rows}
    return {"index": _about(index), **me, "relations": relations}


# ─────────────────────────── crates, files, outline ───────────────────────────


@router.get("/api/code/crates")
def crates(
    response: Response,
    external: bool = False,
    index: Loaded = Depends(_asked),
    diff: Diff | None = Depends(_compared),
    db: Session = Depends(get_db),
):
    """Every crate that has files, by name: its files and their lines, how many symbols stand in
    them, and how many of each kind. With `external=1` the crates without files follow, by name:
    `origin` is `std` or `crate` (from a registry), and `symbols` are those of them that scx uses.
    With `since` each has `changes`: how many symbols were `added`, `removed` and `changed`."""
    kept = _all(db, index)
    counted = select(FILE.c.crate, func.count(), func.sum(FILE.c.line_count))
    rows = db.execute(counted.where(FILE.c.index_id == index.id).group_by(FILE.c.crate)).all()
    out = []
    for crate, files, lines in sorted(rows):
        kinds = dict(sorted(kept.kinds.get(crate, {}).items()))
        symbols = sum(kinds.values())
        out.append({"crate": crate, "files": files, "lines": int(lines), "symbols": symbols, "kinds": kinds})
    if external:
        with_files = {r["crate"] for r in out}
        for crate in sorted(kept.outside.keys() - with_files):
            origins = kept.outside[crate]
            row = {"crate": crate, "origin": origins.most_common(1)[0][0], "files": 0, "lines": 0}
            out.append(row | {"symbols": origins.total(), "kinds": {}})
    if diff:
        for r in out:
            r["changes"] = _changes(diff.crates.get(r["crate"]))
    _heads(response, index, len(out))
    return out


def _file_out(kept: Kept, r, diff: Diff | None = None) -> dict:
    out = {"path": r.path, "crate": r.crate, "lines": r.line_count, "symbols": len(kept.files.get(r.n, ()))}
    return out | ({"changes": _changes(diff.files.get(r.path))} if diff else {})


@router.get("/api/code/files")
def files(
    response: Response,
    crate: str | None = None,
    limit: int = Query(default=500, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    index: Loaded = Depends(_asked),
    diff: Diff | None = Depends(_compared),
    db: Session = Depends(get_db),
):
    """The files by path, each with its lines and how many symbols stand in it. `crate` takes
    several with commas; without it all files. The header `X-Total-Count` says how many there are
    in all: a page holds 500 at most. With `since` each has `changes`, as the crates do; a file that
    is gone is not in the list."""
    conds = [FILE.c.index_id == index.id]
    if crates := core._csv(crate):
        conds.append(FILE.c.crate.in_(crates))
    total = db.scalar(select(func.count()).select_from(FILE).where(*conds)) or 0
    rows = db.execute(select(FILE).where(*conds).order_by(FILE.c.path).limit(limit).offset(offset)).all()
    _heads(response, index, total)
    kept = _all(db, index)
    return [_file_out(kept, r, diff) for r in rows]


def _path(file: str) -> str:
    """A path as the index has it, or the end of one, also from a Windows path."""
    return file.strip().replace("\\", "/").removeprefix("./").strip("/")


@router.get("/api/code/outline")
def outline(
    file: str = Query(min_length=1),
    since: str | None = None,
    index: Loaded = Depends(_asked),
    diff: Diff | None = Depends(_compared),
    db: Session = Depends(get_db),
):
    """Every symbol of a file in the order of the file, never cut: what to read before the file, or
    in its place. `file` is the path, or the end of it (whole names: `vector3d.rs`, `sweep/ends.rs`).
    409 with up to 20 `candidates` if that fits several files. With `since`, `removed` are the symbols
    that this file had in that commit and that are gone."""
    end = _path(file)
    rows = db.execute(select(FILE).where(FILE.c.index_id == index.id).order_by(FILE.c.path)).all()
    fits = [r for r in rows if r.path == end] or [r for r in rows if end and r.path.endswith("/" + end)]
    if not fits:
        raise HTTPException(404, f"No file '{file}' in the code index. `cli.py files CRATE` lists those of a crate.")
    kept = _all(db, index)
    if len(fits) > 1:
        message = f"{len(fits)} files fit '{file}'. Name one by its path, or by more of the end of it."
        if len(fits) > CANDIDATES:
            message += f" Here are the first {CANDIDATES}."
        raise HTTPException(409, {"message": message, "candidates": [_file_out(kept, r) for r in fits[:CANDIDATES]]})
    found = _symbols(db, index, kept.files.get(fits[0].n, ()))
    in_order = sorted(found.values(), key=lambda s: (s["start"], s["n"]))
    answer = {"index": _about(index), "file": _file_out(kept, fits[0], diff), "symbols": in_order}
    if diff:
        _mark(diff, in_order)
        gone = [c.n for c in diff.changes if c.change == "removed" and c.path == fits[0].path]
        before = _symbols(db, _choose(_loaded(db), since), gone) if gone else {}
        answer["removed"] = [before[n] for n in gone]
    return answer


# ─────────────────────────── two commits ───────────────────────────


def _two(
    old: str | None = Query(
        default=None, alias="from", description="The older commit, named like `commit`; the one before `to` without it"
    ),
    new: str | None = Query(default=None, alias="to", description="The newer commit; the newest without it"),
    db: Session = Depends(get_db),
) -> tuple[Loaded, Loaded]:
    rows = _loaded(db)
    to = _choose(rows, new)
    if old:
        return _choose(rows, old), to
    before = rows[rows.index(to) + 1 :]
    if not before:
        raise HTTPException(
            404,
            f"No commit before {to.commit_sha[:12]} is loaded to compare it with. "
            "code-index\\run_index.ps1 -Commit makes the index of one.",
        )
    return before[0], to


def _commit_out(index: Loaded) -> dict:
    return _about(index) | {"commit_date": index.commit_date, "commit_subject": index.commit_subject}


@router.get("/api/code/diff")
def diff_counts(crate: str | None = None, two: tuple[Loaded, Loaded] = Depends(_two), db: Session = Depends(get_db)):
    """How many symbols were `added`, `removed` and `changed` from one commit to another: in all, and in
    every crate where any was. With `crate` (several with commas) also in every file of it, under
    `files`. A symbol is the same one if its id is, and changed if its text is another; a module and
    an outside symbol never count as changed. A new name is one removed and one added."""
    diff = _diff(db, *two)
    counts = Counter(c.change for c in diff.changes)
    answer = {
        "from": _commit_out(two[0]),
        "to": _commit_out(two[1]),
        "counts": _changes(counts),
        "crates": [{"crate": name, **_changes(diff.crates[name])} for name in sorted(diff.crates)],
    }
    if crates := set(core._csv(crate)):
        paths = sorted({c.path for c in diff.changes if c.path is not None and c.crate in crates})
        answer["files"] = [{"path": path, **_changes(diff.files[path])} for path in paths]
    return answer


@router.get("/api/code/diff/symbols")
def diff_symbols(
    response: Response,
    crate: str | None = None,
    file: str | None = None,
    change: str | None = None,
    kind: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    two: tuple[Loaded, Loaded] = Depends(_two),
    db: Session = Depends(get_db),
):
    """The symbols that are not the same in two commits, by file and line, outside ones last. `change` is
    `added`, `removed` or `changed`. The other fields are those of the symbol in `to`, or in `from`
    if it was removed. A changed one has `lines_was`, where it stood, and `sig_was` if its signature
    is another. `crate`, `change` and `kind` take several with commas, `file` a path or the end of
    one. `X-Total-Count` says how many there are in all, `X-Code-Commit` names `to`."""
    if unknown := sorted(set(core._csv(change)) - set(CHANGES)):
        raise HTTPException(422, f"Unknown change {unknown}. There are: {', '.join(CHANGES)}")
    old, new = two
    hits = _diff(db, old, new).changes
    if changes := set(core._csv(change)):
        hits = [c for c in hits if c.change in changes]
    if crates := set(core._csv(crate)):
        hits = [c for c in hits if c.crate in crates]
    if kinds := set(core._csv(kind)):
        hits = [c for c in hits if c.kind in kinds]
    if file:
        end = _path(file)
        hits = [c for c in hits if c.path and (c.path == end or c.path.endswith("/" + end))]
    page = hits[offset : offset + limit]
    now = _symbols(db, new, [c.n for c in page if c.change != "removed"])
    was = _symbols(db, old, [c.n if c.change == "removed" else c.was for c in page if c.change != "added"])
    out = []
    for c in page:
        row = {"change": c.change, **(was if c.change == "removed" else now)[c.n]}
        if c.was is not None:
            before = was[c.was]
            row["lines_was"] = [before["start"], before["end"]]
            if before["sig"] != row["sig"]:
                row["sig_was"] = before["sig"]
        out.append(row)
    _heads(response, new, len(hits))
    return out


def _neighbours(db: Session, index: Loaded, n: int | None, side: str) -> dict[str, int]:
    """The callers or the callees of a symbol, by `calls` and `uses`: their ids and numbers, the most
    used first."""
    if n is None:
        return {}
    here, there = (EDGE.c.dst, EDGE.c.src) if side == "callers" else (EDGE.c.src, EDGE.c.dst)
    other = and_(SYMBOL.c.index_id == EDGE.c.index_id, SYMBOL.c.n == there)
    stmt = select(SYMBOL.c.id, SYMBOL.c.n).select_from(EDGE.join(SYMBOL, other))
    stmt = stmt.where(EDGE.c.index_id == index.id, here == n, there != n, EDGE.c.kind.in_(("calls", "uses")))
    rows = db.execute(stmt.order_by(SYMBOL.c.external, SYMBOL.c.refs_in.desc(), SYMBOL.c.n))
    return {r.id: r.n for r in rows}


@router.get("/api/code/diff/symbol")
def diff_symbol(
    id: str = Query(min_length=1), two: tuple[Loaded, Loaded] = Depends(_two), db: Session = Depends(get_db)
):
    """One symbol in two commits: `from` and `to` (null where it is not there), its `change` (empty if its
    text is the same), and the `callers` and `callees` that were `added` and `removed`, 100 each at
    most; `more` says how many further ones there are. `id` as for the tree; it is looked for in
    `to`, and in `from` if it is not there."""
    old, new = two

    def same_in(index: Loaded, symbol: dict) -> dict | None:
        """The symbol with this id in the other index."""
        found = select(SYMBOL.c.n).where(SYMBOL.c.index_id == index.id, SYMBOL.c.id_sha == id_sha(symbol["id"]))
        n = db.scalar(found)
        return None if n is None else _symbols(db, index, [n])[n]

    try:
        now = _named(db, new, id)
        was = same_in(old, now)
    except HTTPException as e:
        if e.status_code != 404:
            raise
        was, now = _named(db, old, id), None
    if now is None:
        change = "removed"
    else:
        change = _diff(db, old, new).of.get(now["n"], "")
    answer = {"from": was, "to": now, "change": change}
    for side in ("callers", "callees"):
        before = _neighbours(db, old, was and was["n"], side)
        after = _neighbours(db, new, now and now["n"], side)
        came = [n for other, n in after.items() if other not in before]
        went = [n for other, n in before.items() if other not in after]
        answer[side] = {"more": {}}
        for word, index, ns in (("added", new, came), ("removed", old, went)):
            found = _symbols(db, index, ns[:MAX_CAME])
            answer[side][word] = [found[n] for n in ns[:MAX_CAME]]
            answer[side]["more"][word] = max(len(ns) - MAX_CAME, 0)
    return answer


# ─────────────────────────── similar symbols ───────────────────────────


def _alike(p: Pair) -> dict:
    return {"score": p.score, "by": p.by, "lines": p.lines, "same": p.same}


def _similar_to(db: Session, index, n: int, most: int) -> tuple[list[dict], int]:
    """The symbols that are like this one, the most alike first, and how many there are in all."""
    pairs = _pairs(db, index).of.get(n, [])
    others = {p.b if p.a == n else p.a: p for p in pairs[:most]}
    found = _symbols(db, index, others) if others else {}
    return [found[other] | _alike(p) for other, p in others.items()], len(pairs)


@router.get("/api/code/similar")
def similar(
    response: Response,
    id: str | None = Query(default=None, min_length=1),
    crate: str | None = None,
    kind: Literal["semantic", "token"] | None = None,
    across: bool | None = None,
    min: float = Query(default=0, ge=0, le=1),
    min_same: float = Query(default=0, ge=0, le=1),
    sort: Literal["score", "same", "lines"] = "score",
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    index: Loaded = Depends(_asked),
    db: Session = Depends(get_db),
):
    """With `id` (as for the tree): `symbol` and the symbols `similar` to it, the most alike first, 100
    at most. The other parameters are for the pairs and change nothing here.

    Without `id`: the pairs as a plain array, each once, with its two symbols `a` and `b`. `crate`:
    one of the two is in it (several with commas). `kind`: that scan found it. `across=1`: the two
    are in different crates, `across=0`: in the same. `min` and `min_same` are the least `score` and
    `same`. `sort`: `score`, `same` or `lines`, the highest first. The header `X-Total-Count` says how
    many pass the filters.

    In both, `by` has what each scan says, from 0 to 1: `semantic` is how alike a model finds the
    two, `token` the share of the smaller one's lines that a run of equal tokens covers. `score` is
    the higher of the two, and `lines` (the size of what was compared) and `same` (the share of
    equal text, from 0 to 1: high for a copy, low for two that only do alike things) are those of the
    scan with that score."""
    if id is not None:
        me = _named(db, index, id)
        return {"index": _about(index), "symbol": me, "similar": _similar_to(db, index, me["n"], MAX_SIMILAR)[0]}
    pairs = [p for p in _pairs(db, index).pairs if p.score >= min and p.same >= min_same]
    if crates := set(core._csv(crate)):
        pairs = [p for p in pairs if p.crates & crates]
    if kind:
        pairs = [p for p in pairs if kind in p.by]
    if across is not None:
        pairs = [p for p in pairs if (len(p.crates) == 2) == across]
    if sort != "score":
        pairs.sort(key=lambda p: -getattr(p, sort))
    page = pairs[offset : offset + limit]
    found = _symbols(db, index, {n for p in page for n in (p.a, p.b)})
    _heads(response, index, len(pairs))
    return [{"a": found[p.a], "b": found[p.b], **_alike(p)} for p in page]


# ─────────────────────────── the tree ───────────────────────────


def _relations(
    db: Session, index_id: int, near: dict[int, str], side: str, kinds: list[str], external: bool, hub: int | None
) -> dict[int, tuple[int, list]]:
    """What each symbol of `near` (its number and kind) is related to on one side, in one query: how
    many relations there are, and the rows (other symbol, via, times, line, whether it is an outside
    one). Of a symbol with more than `hub` relations only the count is worth reading, so it comes
    with one row. Without `external`, relations to outside symbols are neither read nor counted.

    `implements` leads from a method to the method of the trait. A call of the trait's method may
    run the other one, so for methods the way is turned round: the callers of a method include
    those of the trait's method, and below the trait's method stand those that implement it."""
    here, there = (EDGE.c.dst, EDGE.c.src) if side == "up" else (EDGE.c.src, EDGE.c.dst)

    def arm(at, other, via, *where):
        columns = (at.label("near"), other.label("far"), via.label("via"), EDGE.c.times, EDGE.c.first_line)
        stmt = select(*columns).where(EDGE.c.index_id == index_id, EDGE.c.src != EDGE.c.dst, *where)
        if external:
            return stmt
        far = and_(SYMBOL.c.index_id == EDGE.c.index_id, SYMBOL.c.n == other)
        return stmt.select_from(EDGE.join(SYMBOL, far)).where(SYMBOL.c.external.is_(False))

    arms = []
    methods = [n for n, kind in near.items() if kind == "fn"]
    rest = [n for n, kind in near.items() if kind != "fn"]
    if plain := [k for k in kinds if k != "implements"]:
        arms.append(arm(here, there, EDGE.c.kind, here.in_(list(near)), EDGE.c.kind.in_(plain)))
    if "implements" in kinds and rest:
        arms.append(arm(here, there, EDGE.c.kind, here.in_(rest), EDGE.c.kind == "implements"))
    if "implements" in kinds and methods:
        via = literal("implementation_of" if side == "up" else "implemented_by")
        arms.append(arm(there, here, via, there.in_(methods), EDGE.c.kind == "implements"))
    rel = (union_all(*arms) if len(arms) > 1 else arms[0]).subquery("rel")
    if hub is None:
        read = select(rel, literal(0).label("total")).subquery("rows_read")
    else:
        counted = select(
            rel,
            func.count().over(partition_by=rel.c.near).label("total"),
            func.row_number().over(partition_by=rel.c.near, order_by=rel.c.far).label("nth"),
        ).subquery("counted")
        read = select(counted).where(or_(counted.c.total <= hub, counted.c.nth == 1)).subquery("rows_read")
    if external:
        # Only now, so that nothing is looked up for the many relations of a hub
        far = and_(SYMBOL.c.index_id == index_id, SYMBOL.c.n == read.c.far)
        stmt = select(read, SYMBOL.c.external.label("outside")).select_from(read.join(SYMBOL, far))
    else:
        stmt = select(read, literal(0).label("outside"))
    out: dict[int, tuple[int, list]] = {}
    for r in db.execute(stmt):
        row = (r.far, r.via, r.times, r.first_line, bool(r.outside))
        out.setdefault(r.near, (r.total, []))[1].append(row)
    return {n: (total or len(rows), rows) for n, (total, rows) in out.items()}


def _side(
    db: Session,
    index,
    root: dict,
    side: str,
    depth: int,
    *,
    kinds: list[str],
    external: bool,
    limit: int,
    hub: int,
) -> tuple[list[dict], dict]:
    """One side of the tree, level by level, and what the root itself has beyond it."""
    top = {"n": root["n"], "kind": root["kind"], "external": False, "more": 0, "why": ""}
    nodes: list[dict] = []
    # Every symbol of the answer on this side, and for each one what it is related to
    seen = {root["n"]}
    related: dict[int, set[int]] = {}
    level = [top]
    for step in range(depth + 1):
        near = {x["n"]: x["kind"] for x in level}
        found = _relations(db, index.id, near, side, kinds, external, hub if step else None)
        chosen: dict[int, dict] = {}
        for x in level:
            total, rows = found.get(x["n"], (0, []))
            if step and total > hub:
                # Its relations were not read, so all of them count as further ones
                x["more"], x["why"] = total, "external" if x["external"] else "hub"
                continue
            related[x["n"]] = {far for far, *_ in rows}
            if x["external"]:
                x["why"] = "external"
                continue
            if step == depth:
                x["why"] = "depth"
                continue
            room = min(limit, MAX_SIDE - len(nodes) - len(chosen))
            # Outside symbols last: operators and iterators are used most and would push out the rest
            for far, via, times, line, _ in sorted(rows, key=lambda r: (r[4], -r[2], r[1], r[0])):
                if far in seen:
                    continue
                if room <= 0:
                    x["why"] = "size" if len(nodes) + len(chosen) >= MAX_SIDE else "limit"
                    break
                room -= 1
                seen.add(far)
                chosen[far] = {"depth": step + 1, "parent": x["n"], "via": via, "times": times, "at": line}
        if not chosen:
            break
        rows = _symbols(db, index, chosen)
        level = [{**rows[n], **way, "more": 0, "why": ""} for n, way in chosen.items()]
        nodes += level
    for x in (top, *nodes):
        if x["n"] in related:
            # A symbol that has its place elsewhere on this side is in the answer
            x["more"] = len(related[x["n"]] - seen)
        if not x["more"]:
            x["why"] = ""
    return nodes, {"more": top["more"], "why": top["why"]}


@router.get("/api/code/tree")
def tree(
    id: str = Query(min_length=1),
    up: int = Query(default=2, ge=0, le=10),
    down: int = Query(default=2, ge=0, le=10),
    kinds: str | None = None,
    external: bool = True,
    limit: int = Query(default=25, ge=1, le=400),
    hub: int = Query(default=200, ge=1, le=5000),
    similar: bool = True,
    index: Loaded = Depends(_asked),
    diff: Diff | None = Depends(_compared),
    db: Session = Depends(get_db),
):
    """The two-sided tree around a symbol: `up` are the symbols that refer to it and those that refer
    to them, `down` the other way, each to the depth that `up` and `down` ask for.

    A symbol stands once on a side, at its smallest depth, under the first parent that reached it.
    `parent` is the `n` of the node one step nearer the root; `via`, `times` and `at` (a line in the
    file of the symbol that refers) describe that one relation. Under one parent the symbols with a
    file come first, then the outside ones (`external`), and in each group the most often used
    first. `limit` keeps the first ones in this order, so outside symbols never push one of scx out.

    `more` says how many further symbols a node has on its side that are not in the answer, and
    `why`: `depth`, `limit` (more than `limit` for one node), `hub` (more than `hub` relations, so it
    is not followed, and `more` counts all of them), `external` (never followed) or `size` (a side
    holds 400 symbols at most). `cut` says the same of the root, whose relations are always read.

    `via` is `calls`, `uses` or `implements` where the relation runs with the tree: in `up` the node
    does it to its parent, in `down` the parent does it to the node. Between two functions
    `implements` is turned round, as a call of a trait's method may run any method that implements
    it: in `down`, `implemented_by` leads from a trait's method to those methods; in `up`,
    `implementation_of` leads from such a method to the trait's method, whose callers follow.

    `kinds` narrows the relations to some of `calls`, `uses` and `implements` (with it both turned
    ones). `external=0` leaves outside symbols out, also of `limit`, `hub` and every `more`.

    `similar` are the symbols that are like the root, as in `GET /api/code/similar?id=`, 25 at most;
    `cut.similar` says how many more there are. They stand beside the tree and are not followed.
    `similar=0` leaves both out."""
    chosen = core._csv(kinds) or list(EDGE_KINDS)
    if unknown := sorted(set(chosen) - set(EDGE_KINDS)):
        raise HTTPException(422, f"Unknown kind of relation {unknown}. There are: {', '.join(EDGE_KINDS)}")
    root = _named(db, index, id)
    rules = {"kinds": chosen, "external": external, "limit": limit, "hub": hub}
    above, cut_above = _side(db, index, root, "up", up, **rules)
    below, cut_below = _side(db, index, root, "down", down, **rules)
    answer = {
        "index": _about(index),
        "root": root,
        "up": above,
        "down": below,
        "cut": {"up": cut_above, "down": cut_below},
    }
    if similar:
        answer["similar"], total = _similar_to(db, index, root["n"], TREE_SIMILAR)
        more = total - len(answer["similar"])
        answer["cut"]["similar"] = {"more": more, "why": "limit" if more else ""}
    _mark(diff, [root, *above, *below, *answer.get("similar", [])])
    return answer
