"""The findings, files, crates, pull requests and leads as one graph, to walk through.

    GET /api/graph                      the map, or the surroundings of one node (`center`, `depth`)
    GET /api/graph/node?id=F119         one node with its neighbours, by kind of connection
    GET /api/graph/path?from=F119&to=PR2560
    GET /api/graph/search?q=sweep       nodes by a word, to start from

Node ids: `F119` a finding, `L-119` a lead, `PR2560` a pull request, `file:crates/x/src/a.rs` and
`crate:scx-make`. Nothing is stored for the graph: every request puts it together from the tables.

An edge goes from the thing that says something to the thing it says it about:

    F    depends_on, found_during, overlaps, folded_into, supersedes, related    F
    F    part_of        F       the bundle it belongs to
    F    touches        file    with the lines
    F    in_crate       crate
    file in_crate       crate
    PR   fixes          F
    F    waits_for      PR
    F    related_pr     PR
    PR   changes        file    open and draft PRs only
    L    promoted_to, folded_into    F
    L    touches        file
"""

from collections import Counter, defaultdict, deque
from collections.abc import Iterator
from dataclasses import dataclass
import heapq
import re

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from . import main as core
from .db import get_db
from .kept import kept
from .links import PR_URL, has_landed
from .models import Finding, FindingFile, FindingPr, FindingRelation, Lead, PullRequest, PullRequestFile
from .workflow import OPEN_STATES, claim_is_live

router = APIRouter()

NODE_TYPES = ("finding", "file", "crate", "pr", "lead")
# A walk ends at a crate unless it starts there: half of the map hangs on each
HUBS = ("crate",)
RESOLVED = ("done", "wontfix")

# What a step over an edge costs when a way is looked for: the less it says about its two ends, the
# more. If all cost the same, most ways would lead through some pull request that happens to change
# the same file, which explains nothing.
EDGE_COST = {
    # Somebody wrote down that these two belong together
    "depends_on": 1,
    "found_during": 1,
    "overlaps": 1,
    "folded_into": 1,
    "supersedes": 1,
    "related": 1,
    "part_of": 1,
    "fixes": 1,
    # True, but looser: a PR to wait for or to know of, where a lead went, the file it is about
    "waits_for": 2,
    "related_pr": 2,
    "promoted_to": 2,
    "led_to": 2,
    "touches": 2,
    # Chance, mostly: a pull request changes many files, and a crate holds half of the map
    "changes": 4,
    "in_crate": 6,
}
# A kind that is not in the table can only be an old relation between findings
RELATION_COST = 1


@dataclass(frozen=True, order=True)
class Edge:
    source: str
    target: str
    kind: str
    note: str = ""

    def out(self) -> dict:
        return {"source": self.source, "target": self.target, "kind": self.kind, "note": self.note}


class Graph:
    def __init__(self) -> None:
        self.nodes: dict[str, dict] = {}
        self._out: dict[str, list[Edge]] = defaultdict(list)
        self._in: dict[str, list[Edge]] = defaultdict(list)
        self._have: set[tuple[str, str, str]] = set()

    def node(self, id: str, type: str, label: str, title: str, **data) -> None:
        self.nodes.setdefault(id, {"id": id, "type": type, "label": label, "title": title, **data})

    def edge(self, source: str, target: str, kind: str, note: str = "") -> None:
        # One edge of a kind between two nodes, however often the tables say it
        if (
            source in self.nodes
            and target in self.nodes
            and source != target
            and (source, target, kind) not in self._have
        ):
            self._have.add((source, target, kind))
            e = Edge(source, target, kind, note)
            self._out[source].append(e)
            self._in[target].append(e)

    def around(self, id: str) -> Iterator[tuple[Edge, str]]:
        """Every edge of a node with the node at its other end, the outgoing ones first."""
        for e in self._out.get(id, ()):
            yield e, e.target
        for e in self._in.get(id, ()):
            yield e, e.source

    def degree(self, id: str) -> int:
        return len(self._out.get(id, ())) + len(self._in.get(id, ()))

    def view(self, id: str, **more) -> dict:
        return {**self.nodes[id], "degree": self.degree(id), **more}

    def edges_among(self, ids: set[str]) -> list[dict]:
        return [e.out() for i in ids for e in self._out.get(i, ()) if e.target in ids]


# ─────────────────────────── ids ───────────────────────────


def finding_id(n: int) -> str:
    return f"F{n}"


def pr_id(n: int) -> str:
    return f"PR{n}"


def lead_id(n: int) -> str:
    return f"L-{n}"


def file_id(path: str) -> str:
    return "file:" + path.replace("\\", "/")


def crate_id(name: str) -> str:
    return "crate:" + name


_FINDING = re.compile(r"^[Ff]?(\d+)$")
_LEAD = re.compile(r"^[Ll]-?(\d+)$")
_PR = re.compile(r"^(?:[Pp][Rr][-#:]?|#)(\d+)$")


def named(db: Session, raw: str) -> tuple["Graph", str]:
    """The graph and in it the id of the node that `raw` names. Also takes `119`, `#2560`, a bare
    path, a crate name and an old id like `bugs-0013`."""
    g = current(db)
    raw = raw.strip()
    if raw in g.nodes:
        return g, raw
    if m := _FINDING.match(raw):
        want = finding_id(int(m.group(1)))
    elif m := _LEAD.match(raw):
        want = lead_id(int(m.group(1)))
    elif m := _PR.match(raw):
        want = pr_id(int(m.group(1)))
    elif raw.startswith(("file:", "crate:")):
        want = raw.replace("\\", "/")
    elif "/" in raw or "\\" in raw:
        want = file_id(raw)
    elif crate_id(raw) in g.nodes:
        want = crate_id(raw)
    else:
        legacy = db.scalar(select(Finding.id).where(Finding.legacy_id == raw))
        want = finding_id(legacy) if legacy else raw
    if want not in g.nodes and want.startswith("L-"):
        # A lead that is not on the map (dismissed): asked by its number, it gets a graph of its own
        lead = db.scalar(select(Lead).where(Lead.id == int(want[2:])).options(selectinload(Lead.files)))
        if lead:
            g = build(db)
            _lead_node(g, lead)
    if want not in g.nodes:
        raise HTTPException(
            404,
            f"No node '{raw}'. A node is F119 (finding), L-119 (lead), PR2560 (pull request), "
            "file:crates/x/src/a.rs or crate:scx-make. `GET /api/graph/search?q=` finds one by a word.",
        )
    return g, want


# ─────────────────────────── from the tables ───────────────────────────


def _lines(start: int | None, end: int | None, symbol: str) -> str:
    span = "" if start is None else (str(start) if end in (None, start) else f"{start}-{end}")
    return " ".join(x for x in (span, symbol) if x)


def _file_node(g: Graph, path: str, crate: str = "") -> str:
    path = path.replace("\\", "/")
    crate = crate or core._crate_from_path(path)
    g.node(file_id(path), "file", path.rsplit("/", 1)[-1], path, path=path, crate=crate)
    if crate:
        g.node(crate_id(crate), "crate", crate, crate, name=crate)
        g.edge(file_id(path), crate_id(crate), "in_crate")
    return file_id(path)


def _lead_node(g: Graph, lead: Lead) -> None:
    g.node(
        lead_id(lead.id),
        "lead",
        lead_id(lead.id),
        lead.title,
        number=lead.id,
        status=lead.status,
        source=lead.source,
        severity=lead.severity,
        tags=[t for t in lead.suggested_tags.split(",") if t],
    )
    if lead.promoted_finding_id:
        kind = {"promoted": "promoted_to", "folded": "folded_into"}.get(lead.status, "led_to")
        g.edge(lead_id(lead.id), finding_id(lead.promoted_finding_id), kind, lead.status_reason[:200])
    spans: dict[str, list[str]] = defaultdict(list)
    for loc in lead.files:
        spans[loc.file_path].append(_lines(loc.start_line, loc.end_line, loc.symbol))
    for path, notes in spans.items():
        g.edge(lead_id(lead.id), _file_node(g, path), "touches", ", ".join(n for n in notes if n))


def build(db: Session) -> Graph:
    g = Graph()
    ctx = core._heat_context(db)

    findings = db.scalars(
        select(Finding).options(*core.WITHOUT_WRITE_UP, selectinload(Finding.tags), selectinload(Finding.crates))
    ).all()
    for f in findings:
        heat = core._compute_heat(f, ctx)
        g.node(
            finding_id(f.id),
            "finding",
            finding_id(f.id),
            f.title,
            number=f.id,
            status=f.status,
            severity=f.severity,
            tags=sorted(t.tag for t in f.tags),
            crates=sorted(c.crate_name for c in f.crates),
            heat=heat.score,
            blocked=heat.blocked,
            active=f.status in core.ACTIVE_STATUSES,
            claimed_by=f.claimed_by if claim_is_live(f) else "",
            legacy_id=f.legacy_id or "",
        )
    for f in findings:
        if f.parent_id:
            g.edge(finding_id(f.id), finding_id(f.parent_id), "part_of")
        for c in f.crates:
            g.node(crate_id(c.crate_name), "crate", c.crate_name, c.crate_name, name=c.crate_name)
            g.edge(finding_id(f.id), crate_id(c.crate_name), "in_crate")

    spans: dict[tuple[int, str, str], list[str]] = defaultdict(list)
    for loc in db.scalars(select(FindingFile)).all():
        spans[(loc.finding_id, loc.file_path, loc.crate_name)].append(_lines(loc.start_line, loc.end_line, loc.symbol))
    for (number, path, crate), notes in spans.items():
        g.edge(finding_id(number), _file_node(g, path, crate), "touches", ", ".join(n for n in notes if n))

    for r in db.scalars(select(FindingRelation)).all():
        g.edge(finding_id(r.from_id), finding_id(r.to_id), r.kind, r.reason)

    for pr in db.scalars(select(PullRequest)).all():
        g.node(
            pr_id(pr.number),
            "pr",
            f"#{pr.number}",
            pr.title or "(not read from GitHub yet)",
            number=pr.number,
            state=pr.state,
            ci=pr.ci,
            landed=has_landed(pr),
            open=pr.state in OPEN_STATES,
            author=pr.author,
            unresolved=pr.unresolved,
            url=PR_URL.format(pr.number),
        )
    for link in db.scalars(select(FindingPr)).all():
        f, pr = finding_id(link.finding_id), pr_id(link.pr_number)
        if link.role == "fixes":
            g.edge(pr, f, "fixes", link.note)
        else:
            g.edge(f, pr, "waits_for" if link.role == "waits_for" else "related_pr", link.note)
    for number, path in db.execute(
        select(PullRequestFile.pr_number, PullRequestFile.file_path)
        .join(PullRequest, PullRequest.number == PullRequestFile.pr_number)
        .where(PullRequest.state.in_(OPEN_STATES))
    ).all():
        g.edge(pr_id(number), _file_node(g, path), "changes")

    # The leads somebody still has to read, and those that became part of a finding
    leads = db.scalars(
        select(Lead)
        .where(or_(Lead.status == "new", Lead.promoted_finding_id.is_not(None)))
        .options(selectinload(Lead.files))
    ).all()
    for lead in leads:
        _lead_node(g, lead)
    return g


def current(db: Session) -> Graph:
    """The graph as it is now. It is kept between requests (see `kept.py`), so do not change it."""
    return kept(db, "graph", build)


# ─────────────────────────── choosing a part ───────────────────────────


def _the_map(
    g: Graph,
    *,
    types: set[str],
    statuses: set[str],
    tags: set[str],
    crates: set[str],
    files: str,
    clashes: bool,
) -> list[str]:
    """The findings that pass the filters, and what hangs on them. The hottest come first."""
    chosen = [
        n["id"]
        for n in g.nodes.values()
        if n["type"] == "finding"
        and (not statuses or n["status"] in statuses)
        and (not tags or tags & set(n["tags"]))
        and (not crates or crates & set(n["crates"]))
    ]
    chosen.sort(key=lambda i: (-g.nodes[i]["heat"], g.nodes[i]["number"]))
    ids = dict.fromkeys(chosen)

    touched: dict[str, set[str]] = defaultdict(set)
    for f in chosen:
        for _, other in g.around(f):
            kind = g.nodes[other]["type"]
            if kind == "file":
                touched[other].add(f)
            elif kind in ("pr", "lead") and kind in types:
                ids[other] = None
    if "file" in types and files != "none":
        for path, by in touched.items():
            changed_by = [e.source for e, _ in g.around(path) if e.kind == "changes"]
            # A file is worth a place when two findings meet there, or a finding and somebody's open PR
            if files == "all" or len(by) > 1 or (clashes and changed_by):
                ids[path] = None
                if clashes and "pr" in types:
                    ids.update(dict.fromkeys(changed_by))
                if "lead" in types:
                    ids.update(
                        dict.fromkeys(e.source for e, _ in g.around(path) if g.nodes[e.source]["type"] == "lead")
                    )
    if "crate" in types:
        for i in list(ids):
            ids.update(dict.fromkeys(e.target for e, _ in g.around(i) if e.kind == "in_crate" and e.source == i))
    return list(ids)


def _around(
    g: Graph, center: str, depth: int, types: set[str], kinds: set[str], limit: int
) -> tuple[dict[str, int], bool]:
    """The nodes within `depth` steps of `center`, each with its distance."""
    seen = {center: 0}
    queue = deque([center])
    cut = False
    while queue:
        cur = queue.popleft()
        if seen[cur] >= depth or (cur != center and g.nodes[cur]["type"] in HUBS):
            continue
        for e, other in g.around(cur):
            if other in seen or g.nodes[other]["type"] not in types or (kinds and e.kind not in kinds):
                continue
            if len(seen) >= limit:
                cut = True
                break
            seen[other] = seen[cur] + 1
            queue.append(other)
    return seen, cut


def _cheapest(
    g: Graph, start: str, goal: str, allowed: set[str], max_steps: int
) -> tuple[int, tuple[Edge, ...]] | None:
    """The way that costs the least (`EDGE_COST`) in at most `max_steps` steps, with its cost. Of
    equal ones the one with fewer steps, then the first by the names of its edges, so that the
    order of the rows in the database does not matter."""
    heap: list[tuple[int, int, tuple[Edge, ...], str]] = [(0, 0, (), start)]
    # The cheapest way to a node may be too long to go on from. So a node is visited again by a
    # dearer way, but only if that one has fewer steps than every way before it.
    fewest: dict[str, int] = {}
    while heap:
        cost, steps, way, cur = heapq.heappop(heap)
        if cur == goal:
            return cost, way
        if steps >= fewest.get(cur, max_steps):
            continue
        fewest[cur] = steps
        for e, other in g.around(cur):
            if (other == goal or g.nodes[other]["type"] in allowed) and steps + 1 < fewest.get(other, max_steps + 1):
                heapq.heappush(heap, (cost + EDGE_COST.get(e.kind, RELATION_COST), steps + 1, (*way, e), other))
    return None


def _types(value: str | None, default: tuple[str, ...]) -> set[str]:
    got = set(core._csv(value)) or set(default)
    if unknown := got - set(NODE_TYPES):
        raise HTTPException(422, f"Unknown node type {sorted(unknown)}. There are: {', '.join(NODE_TYPES)}")
    return got


# ─────────────────────────── routes ───────────────────────────


@router.get("/api/graph")
def graph(
    center: str | None = None,
    depth: int = Query(default=1, ge=1, le=4),
    types: str | None = None,
    kinds: str | None = None,
    status: str | None = None,
    tag: str | None = None,
    crate: str | None = None,
    files: str = Query(default="shared", pattern="^(shared|all|none)$"),
    clashes: bool = False,
    limit: int = Query(default=2000, ge=1, le=10000),
    db: Session = Depends(get_db),
):
    """Nodes and edges to draw.

    Without `center`: the findings that pass `status` (default: the unfinished ones; `all`), `tag`
    and `crate`, with their PRs and crates and the files that two of them share (`files=all`:
    every file, `none`: no file; `clashes`: also files that an open PR of anybody changes, with
    that PR). With `center`: whatever is within `depth` steps of that node, of any status.
    `types` and `kinds` narrow both to some kinds of node and of edge.
    """
    g = current(db)
    distance: dict[str, int] = {}
    cut = False
    if center:
        g, center = named(db, center)
        want = _types(types, NODE_TYPES)
        distance, cut = _around(g, center, depth, want, set(core._csv(kinds)), limit)
        ids = list(distance)
    else:
        want = _types(types, ("finding", "file", "crate", "pr"))
        statuses = set(core._csv(status)) or set(core.ACTIVE_STATUSES)
        ids = _the_map(
            g,
            types=want,
            statuses=set() if "all" in statuses else statuses,
            tags=set(core._csv(tag)),
            crates=set(core._csv(crate)),
            files=files,
            clashes=clashes,
        )
        cut, ids = len(ids) > limit, ids[:limit]
    chosen = set(ids)
    edges = g.edges_among(chosen)
    if kinds and not center:
        edges = [e for e in edges if e["kind"] in set(core._csv(kinds))]
    nodes = [g.view(i, **({"distance": distance[i]} if center else {})) for i in ids]
    return {
        "center": center,
        "depth": depth if center else None,
        "nodes": nodes,
        "edges": edges,
        "truncated": cut,
        "counts": dict(Counter(n["type"] for n in nodes)),
    }


@router.get("/api/graph/node")
def node(id: str, db: Session = Depends(get_db)):
    """One node and everything one step away, to walk on from. `direction` is `out` when the
    edge starts at this node."""
    g, me = named(db, id)
    neighbours = [
        {"kind": e.kind, "direction": "out" if e.source == me else "in", "note": e.note, "node": g.view(other)}
        for e, other in g.around(me)
    ]
    rank = {t: i for i, t in enumerate(NODE_TYPES)}
    neighbours.sort(
        key=lambda n: (n["kind"], rank[n["node"]["type"]], -n["node"].get("heat", 0), n["node"].get("number", 0))
    )
    return {"node": g.view(me), "neighbours": neighbours, "counts": dict(Counter(n["kind"] for n in neighbours))}


@router.get("/api/graph/path")
def path(
    from_: str = Query(alias="from"),
    to: str = Query(),
    through: str | None = None,
    max_steps: int = Query(default=8, ge=1, le=12),
    db: Session = Depends(get_db),
):
    """The way from one node to another that says the most, over edges in either direction.

    Each step has a cost, and the way with the lowest sum wins, then the one with fewer steps: 1 for
    a relation between findings and for `fixes`, 2 for `touches`, `waits_for`, `related_pr` and what
    became of a lead, 4 for `changes`, 6 for `in_crate`. So a longer way over relations that somebody
    entered comes before a short one through a pull request that happens to change the same file.

    `length` is the number of steps (`max_steps` at most) and `cost` the sum. The way does not go
    through a crate, where almost everything meets, unless `through` names the types to use."""
    g, start = named(db, from_)
    _, goal = named(db, to)
    if start not in g.nodes or goal not in g.nodes:
        # One end is a lead that is not on the map: nothing leads to it but its own files
        g = named(db, goal if goal not in g.nodes else start)[0]
    allowed = _types(through, tuple(t for t in NODE_TYPES if t not in HUBS))
    best = _cheapest(g, start, goal, allowed, max_steps)
    if best is None:
        return {
            "found": False,
            "from": start,
            "to": goal,
            "length": None,
            "nodes": [],
            "edges": [],
            "steps": [],
            "cost": None,
        }
    cost, edges = best
    ids, steps_text = [start], []
    for e in edges:
        forward = e.source == ids[-1]
        nxt = e.target if forward else e.source
        steps_text.append(f"{ids[-1]} {'-' + e.kind + '->' if forward else '<-' + e.kind + '-'} {nxt}")
        ids.append(nxt)
    return {
        "found": True,
        "from": start,
        "to": goal,
        "length": len(edges),
        "nodes": [g.view(i) for i in ids],
        "edges": [e.out() for e in edges],
        "steps": steps_text,
        "cost": cost,
    }


@router.get("/api/graph/search")
def search(
    q: str = Query(min_length=1),
    types: str | None = None,
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """Nodes whose id, name or title holds `q`: one that is named exactly first, then findings
    by heat, then the other kinds."""
    g = current(db)
    want = _types(types, NODE_TYPES)
    word = q.strip().lower()
    hits = []
    for n in g.nodes.values():
        if n["type"] not in want:
            continue
        names = (n["id"].lower(), n["label"].lower(), str(n.get("number", "")), n.get("legacy_id", "").lower())
        if word in names:
            exact = 0
        elif word in n["title"].lower() or word in n["id"].lower():
            exact = 1
        else:
            continue
        hits.append((exact, NODE_TYPES.index(n["type"]), -n.get("heat", 0), n["id"]))
    hits.sort()
    return [g.view(i) for *_, i in hits[:limit]]
