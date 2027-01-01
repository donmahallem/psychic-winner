#!/usr/bin/env python3
"""Host-side CLI for humans and coding agents to interact with the scx Findings Tracker (v2)
and sync live GitHub PR status via `gh` (zero tokens stored inside Docker).

Uses Python standard library only.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_URL = os.environ.get("TRACKER_URL", "http://127.0.0.1:8090")
HERE = Path(__file__).resolve().parent
# A clone with the whole history. It decides what is on `main`, and knows files of older commits.
DEFAULT_GIT = os.environ.get("TRACKER_GIT", str(HERE.parent.parent / "solidcraft_scx"))
MAIN = "upstream/main"
AGENT = os.environ.get("TRACKER_AGENT", "")


def _req(
    base: str, method: str, path: str, body: dict | None = None, also: tuple[int, ...] = (), heads: dict | None = None
):
    """The answer of the tracker. An error ends the program, unless its code is in `also`. The
    headers of the answer go into `heads`, if there is one."""
    url = base.rstrip("/") + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            raw = resp.read().decode("utf-8")
            if heads is not None:
                heads.update((k.lower(), v) for k, v in resp.headers.items())
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        msg = e.read().decode("utf-8", errors="replace")
        if e.code in also:
            return json.loads(msg)
        sys.exit(f"HTTP {e.code} {method} {path}: {msg}")
    except urllib.error.URLError as e:
        sys.exit(
            f"Tracker not reachable at {base} ({e.reason}). "
            f"Start it with: docker compose -f {HERE / 'docker-compose.yml'} up -d"
        )


def _text(value: str | None) -> str | None:
    """A text argument. `@notes.md` reads the file, `-` reads standard input, `@@x` means "@x"."""
    if value == "-":
        return sys.stdin.buffer.read().decode("utf-8")
    if value and value.startswith("@@"):
        return value[1:]
    if value and value.startswith("@"):
        try:
            return Path(value[1:]).read_text(encoding="utf-8")
        except OSError as e:
            sys.exit(f"Cannot read {value[1:]}: {e.strerror}")
    return value


def _ref(value) -> str:
    return urllib.parse.quote(re.sub(r"^[#fF](?=\d+$)", "", str(value).strip()))


def _fid(args, value) -> int:
    """The number of a finding given as 13, #13 or bugs-0013."""
    ref = re.sub(r"^[#fF](?=\d+$)", "", str(value).strip())
    return int(ref) if ref.isdigit() else _req(args.url, "GET", f"/api/findings/{_ref(ref)}")["id"]


def _who(args) -> str:
    name = args.by or AGENT
    if not name:
        sys.exit("Say who you are: --by NAME, or set TRACKER_AGENT")
    return name


def _git(repo: str, *cmd: str, stdin: str | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", repo, *cmd], input=stdin, capture_output=True, text=True, encoding="utf-8")


def _prs(f: dict) -> str:
    """PRs in one line, such as `fixes #2348 (OPEN, CI pass); waits for #1008 (CLOSED)`."""
    out = []
    for p in f.get("prs") or []:
        state = "on main" if p["landed"] else p["state"] or "not synced"
        ci = f", CI {p['ci']}" if p["ci"] and not p["landed"] and p["state"] != "CLOSED" else ""
        out.append(f"{p['role'].replace('_', ' ')} #{p['number']} ({state}{ci})")
    return "; ".join(out)


def _parse_file_spec(spec: str) -> dict:
    m = re.match(r"^([^:]+)(?::(\d+)(?:-(\d+))?)?$", spec.strip())
    if not m:
        return {"file_path": spec.strip()}
    s = int(m.group(2)) if m.group(2) else None
    e = int(m.group(3)) if m.group(3) else s
    return {"file_path": m.group(1), "start_line": s, "end_line": e}


def cmd_next(args):
    q = {"unblocked": "true", "limit": str(args.limit)}
    if args.tag:
        q["tag"] = args.tag
    if args.crate:
        q["crate"] = args.crate
    if args.by or AGENT:
        q["me"] = args.by or AGENT
    rows = _req(args.url, "GET", "/api/ranked?" + urllib.parse.urlencode(q))
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    if not rows:
        print("No unblocked findings match.")
        return
    print(f"{'ID':6s} {'HEAT':>5s} {'SEV':8s} {'TAGS':14s} {'FILES':>5s}  TITLE [CRATES]")
    for r in rows:
        tags = ",".join(r["tags"][:3])
        crates = ",".join(r["crates"][:4])
        pr = "".join(f" PR#{p['number']}" for p in r["prs"] if p["role"] == "fixes")
        if r["claimed_by"]:
            pr += f" (yours: {r['claimed_by']})"
        if r["clashing_prs"]:
            pr += f" !clash {','.join('#' + str(n) for n in r['clashing_prs'][:4])}"
        if r["freshness"] == "changed":
            pr += " !files changed"
        print(
            f"F{r['id']:<5d} {r['heat_score']:5.1f} {r['severity']:8s} {tags:14s} "
            f"{r['file_count']:5d}  {r['title'][:70]}{pr} [{crates}]"
        )


def cmd_show(args):
    f = _req(args.url, "GET", f"/api/findings/{_ref(args.id)}")
    if args.json:
        print(json.dumps(f, indent=2))
        return
    h = f["heat"]
    legacy = f" ({f['legacy_id']})" if f.get("legacy_id") else ""
    print(f"F{f['id']}{legacy}: {f['title']}")
    print(
        f"Status: {f['status']} | Severity: {f['severity']} | Tags: {', '.join(f['tags']) or '-'} | "
        f"Heat: {h['score']:.1f}/100 (impact={h['impact']}, conf={h['confidence']}, "
        f"effort={h['effort']}, risk={h['conflict_risk']}, maint={h['maintainer_signal']}, unblocks={h['unblocks_count']})"
    )
    if f.get("baseline_commit") or f.get("last_verified_commit"):
        print(
            f"Commit: baseline={f.get('baseline_commit') or '-'} | "
            f"verified={f.get('last_verified_commit') or '-'}"
        )
    if f["prs"]:
        print("PRs:", _prs(f))
    if f["issue_number"]:
        print(f"Issue: #{f['issue_number']}")
    if f["landed_commit"]:
        print("On main as:", f["landed_commit"][:10])
    if f["claimed_by"]:
        print(f"Claimed by: {f['claimed_by']} since {f['claimed_at'][:16]} UTC")
    for label, key in (("Why", "status_reason"), ("Left", "remaining"), ("Advice", "advice")):
        if f[key]:
            print(f"{label}: {f[key]}")
    if f["waits_for_prs"] or f["blocked_by"]:
        print("Waits for:", ", ".join([f"PR #{n}" for n in f["waits_for_prs"]] + [f"F{n}" for n in f["blocked_by"]]))
    if f["clashing_prs"]:
        print("Open PRs that change its files:", ", ".join(f"#{n}" for n in f["clashing_prs"]))
    if f["freshness"] == "changed":
        print("Changed since it was checked (look again, then `verify`):", ", ".join(f["changed_files"]))
    if f["crates"]:
        print("Crates:", ", ".join(f["crates"]))
    if f["files"]:
        print("Files:")
        for loc in f["files"]:
            span = f":{loc['start_line']}" + (f"-{loc['end_line']}" if loc["end_line"] and loc["end_line"] != loc["start_line"] else "") if loc["start_line"] else ""
            print(f"  - {loc['file_path']}{span}" + (f" ({loc['symbol']})" if loc["symbol"] else ""))
    if f["relations"]:
        print("Relations:")
        for r in f["relations"]:
            arrow = f"{r['kind']} ->" if r["direction"] == "outgoing" else f"<- {r['kind']}"
            print(f"  - {arrow} F{r['other_id']} ({r['other_status']}): {r['reason']}")
    if f["overlaps"]:
        print("Overlaps:")
        for o in f["overlaps"]:
            tag = "LINE OVERLAP" if o["line_overlap"] else "same file"
            print(f"  - [{tag}] F{o['other_id']} ({o['other_status']}) on {o['file_path']} ({o['my_lines']} vs {o['other_lines']})")
    if args.full:
        for label, key in (("Problem", "problem"), ("Root Cause", "cause"), ("Plan", "plan"), ("Verification", "verification"), ("Scope Notes", "scope_notes"), ("Other sections", "extra_md")):
            if f.get(key):
                print(f"\n## {label}\n{f[key]}")
        notes = [e for e in reversed(f["events"]) if e["event_type"] == "note"]
        if notes:
            print("\n## Progress")
        for e in notes:
            print(f"[{e['created_at'][:16]}{' ' + e['author'] if e['author'] else ''}] {e['detail'] or e['summary']}")
    else:
        hidden = [k for k in ("problem", "cause", "plan", "verification", "scope_notes", "extra_md") if f[k]]
        if hidden:
            print(f"(write-up: {', '.join(hidden)}; use --full)")


def cmd_overlaps(args):
    q = {"active_only": "false" if args.all else "true"}
    if args.file:
        q["file"] = args.file
    groups = _req(args.url, "GET", "/api/overlaps?" + urllib.parse.urlencode(q))
    if args.json:
        print(json.dumps(groups, indent=2))
        return
    if not groups:
        print("No overlapping files found.")
        return
    for g in groups:
        tag = " [LINE OVERLAP]" if g["line_overlap"] else ""
        print(f"{g['file_path']} ({g['finding_count']} findings){tag}")
        for f in g["findings"]:
            print(f"  - F{f['id']} ({f['status']}, {f['lines']}): {f['title'][:75]}")


def cmd_add(args):
    body = {
        "title": args.title,
        "status": args.status,
        "severity": args.severity,
        "tags": [t.strip() for t in (args.tags or "bug").split(",") if t.strip()],
        "crates": [c.strip() for c in (args.crates or "").split(",") if c.strip()],
        "files": [_parse_file_spec(f) for f in (args.file or [])],
        "advice": args.advice or "",
        "baseline_commit": args.commit or "",
        "source": args.source or "manual",
        "prs": {n: "fixes" for n in args.pr or []} | {n: "waits_for" for n in args.waits_for or []},
        "issue_number": args.issue,
        "status_reason": args.why or "",
        "problem": _text(args.problem) or "",
        "cause": _text(args.cause) or "",
        "plan": _text(args.plan) or "",
        "verification": _text(args.verification) or "",
        "scope_notes": _text(args.scope_notes) or "",
        "extra_md": _text(args.extra) or "",
    }
    for k in ("impact", "confidence", "effort", "conflict_risk", "maintainer_signal"):
        v = getattr(args, k, None)
        if v is not None:
            body[k] = v
    during = _fid(args, args.found_during) if args.found_during else None
    needs = _fid(args, args.depends_on) if args.depends_on else None
    blocks = [_fid(args, x.strip()) for x in (args.blocks or "").split(",") if x.strip()]
    created = _req(args.url, "POST", "/api/findings", body)
    if during:
        _req(args.url, "POST", "/api/relations", {"from_id": created["id"], "to_id": during, "kind": "found_during", "reason": args.reason or f"Discovered while working on #{during}"})
    if needs:
        _req(args.url, "POST", "/api/relations", {"from_id": created["id"], "to_id": needs, "kind": "depends_on", "reason": args.reason or f"Depends on #{needs}"})
    for bid in blocks:
        _req(args.url, "POST", "/api/relations", {"from_id": bid, "to_id": created["id"], "kind": "depends_on", "reason": args.reason or f"Parted out prerequisite from #{bid}"})
        if bid != during:
            _req(args.url, "POST", "/api/relations", {"from_id": created["id"], "to_id": bid, "kind": "found_during", "reason": args.reason or f"Parted out from #{bid}"})
    print(f"Created Finding F{created['id']} (heat={created['heat_score']:.1f}, tags={created['tags']}): {created['title']}")


def cmd_update(args):
    body = {}
    for k in ("status", "severity", "advice", "title", "problem", "cause", "plan", "verification", "scope_notes",
              "remaining", "extra_md", "status_reason", "issue_number", "expected_revision"):
        v = getattr(args, k, None)
        if v is not None:
            body[k] = _text(v) if isinstance(v, str) else v
    if args.verified_commit is not None:
        body["last_verified_commit"] = args.verified_commit
    if args.pr is not None:
        body["pr_number"] = args.pr
    if args.tags is not None:
        body["tags"] = [t.strip() for t in args.tags.split(",") if t.strip()]
    if args.crates is not None:
        body["crates"] = [c.strip() for c in args.crates.split(",") if c.strip()]
    if not body:
        sys.exit("Nothing to change")
    updated = _req(args.url, "PATCH", f"/api/findings/{_ref(args.id)}", body)
    print(f"Updated F{updated['id']}: status={updated['status']} heat={updated['heat_score']:.1f}")


def cmd_rank(args):
    body = {"reason": args.reason or ""}
    for k in ("impact", "confidence", "effort", "conflict_risk", "maintainer_signal"):
        v = getattr(args, k, None)
        if v is not None:
            body[k] = v
    updated = _req(args.url, "POST", f"/api/findings/{_ref(args.id)}/rank", body)
    h = updated["heat"]
    print(f"Ranked F{updated['id']}: heat={h['score']:.1f}/100 (impact={h['impact']}, conf={h['confidence']}, effort={h['effort']}, risk={h['conflict_risk']}, maint={h['maintainer_signal']})")


def cmd_relate(args):
    a, b = _fid(args, args.from_id), _fid(args, args.to_id)
    _req(args.url, "POST", "/api/relations", {"from_id": a, "to_id": b, "kind": args.kind, "reason": args.reason or ""})
    print(f"Linked F{a} --[{args.kind}]--> F{b}")


def cmd_deps(args):
    data = _req(args.url, "GET", f"/api/findings/{_ref(args.id)}/deps")
    if args.json:
        print(json.dumps(data, indent=2))
        return
    r = data["root"]
    prog = data["progress"]
    def badge(n):
        return "DONE" if n["status"] in ("done", "wontfix") else ("READY" if n["ready_now"] else "BLOCKED")

    def pr_txt(n):
        return (" " + " ".join(f"PR#{p['number']}({p['role']})" for p in n.get("prs", []))) if n.get("prs") else ""

    print(f"F{r['id']} [{badge(r)} | {r['status']} | Heat {r['heat_score']:.0f}] {r['title']}{pr_txt(r)}")
    print(f"Prerequisites: {prog['done_prereqs']}/{prog['total_prereqs']} done" + (f" | Ready now: {', '.join('F'+str(x) for x in prog['ready_now_ids'])}" if prog["ready_now_ids"] else ""))

    def _p(nodes, depth=0):
        for n in nodes:
            pad = "  " * depth + "└─ "
            extra = " (shared, see above)" if n.get("already_shown") else ""
            why = f" — {n['reason']}" if n.get("reason") else ""
            print(f"{pad}F{n['id']} [{badge(n)} | {n['status']} | Heat {n['heat_score']:.0f}] {n['title']}{pr_txt(n)}{why}{extra}")
            if n.get("children"):
                _p(n["children"], depth + 1)

    if data["prerequisites"]:
        print("\nTree below (depends_on):")
        _p(data["prerequisites"])
    if data["execution_order"] and len(data["execution_order"]) > 1:
        print("\nExecution order (leaves -> root):")
        for i, n in enumerate(data["execution_order"], 1):
            print(f"  {i}. F{n['id']} [{badge(n)} | {n['status']}] {n['title']}{pr_txt(n)}")
    if data["dependents"]:
        print("\nUnblocks (dependents above):")
        _p(data["dependents"])


# ─────────────────────────── the graph ───────────────────────────


def _node_line(n: dict) -> str:
    """One node of the graph in a line, with what a reader wants to know of its kind."""
    kind = n["type"]
    if kind == "finding":
        more = (" | blocked" if n.get("blocked") else "") + (f" | claimed by {n['claimed_by']}" if n.get("claimed_by") else "")
        return f"{n['id']} [{n['status']} | {n['severity']} | heat {n['heat']:.0f}{more}] {n['title']}"
    if kind == "pr":
        state = "on main" if n.get("landed") else (n.get("state") or "not synced")
        ci = f", CI {n['ci']}" if n.get("ci") and n.get("open") else ""
        return f"{n['id']} [{state}{ci}] {n['title']}"
    if kind == "lead":
        return f"{n['id']} [{n['status']} | {n['source']}] {n['title']}"
    return f"{n['id']} ({n['degree']} connections)"


def _graph_query(args, **more) -> str:
    q = {k: v for k, v in more.items() if v not in (None, False, "")}
    return urllib.parse.urlencode({k: ("true" if v is True else v) for k, v in q.items()})


def cmd_graph(args):
    q = _graph_query(
        args, center=args.node, depth=args.depth if args.node else None, types=args.types, kinds=args.kinds,
        status=args.status, files=args.files, clashes=args.clashes, limit=args.limit,
    )
    data = _req(args.url, "GET", "/api/graph" + (f"?{q}" if q else ""))
    if args.json:
        print(json.dumps(data, indent=2))
        return
    nodes = {n["id"]: n for n in data["nodes"]}
    cut = "\nThere is more: it was cut off at the limit (--limit)." if data["truncated"] else ""
    if not args.node:
        counts = ", ".join(f"{n} {kind}" for kind, n in sorted(data["counts"].items()))
        print(f"The map: {len(nodes)} nodes ({counts}) and {len(data['edges'])} edges.{cut}")
        print("Most connected:")
        for n in sorted(nodes.values(), key=lambda n: -n["degree"])[:15]:
            print(f"  {_node_line(n)}" + ("" if n["type"] in ("file", "crate") else f" ({n['degree']} connections)"))
        print("Go on with `graph NODE`, `neighbors NODE`, `path NODE NODE` or `find-node WORD`.")
        return
    # Under each node, the nodes one step further out that an edge leads to
    further: dict[str, list[tuple[str, dict, str]]] = {}
    # Edges that lead no further out: between two nodes that are equally far from the centre
    across: list[dict] = []
    for e in data["edges"]:
        a, b = nodes[e["source"]], nodes[e["target"]]
        if a["distance"] + 1 == b["distance"]:
            further.setdefault(a["id"], []).append((b["id"], e, "->"))
        elif b["distance"] + 1 == a["distance"]:
            further.setdefault(b["id"], []).append((a["id"], e, "<-"))
        else:
            across.append(e)
    shown = {data["center"]}

    def _p(at: str, depth: int):
        for other, e, arrow in sorted(further.get(at, []), key=lambda x: (x[1]["kind"], x[0])):
            again = other in shown
            shown.add(other)
            note = f"  ({e['note']})" if e["note"] else ""
            print(f"{'  ' * depth}{e['kind']} {arrow} {_node_line(nodes[other])}{note}{'  (see above)' if again else ''}")
            if not again:
                _p(other, depth + 1)

    print(_node_line(nodes[data["center"]]))
    _p(data["center"], 1)
    if len(nodes) == 1:
        print("  No connections.")
    if across:
        # Without these the text would hide edges that the map shows
        print("Also connected to each other:")
        for e in sorted(across, key=lambda e: (e["source"], e["kind"], e["target"])):
            note = f"  ({e['note']})" if e["note"] else ""
            print(f"  {e['source']} {e['kind']} -> {e['target']}{note}")
    if cut:
        print(cut.strip())


def cmd_neighbors(args):
    data = _req(args.url, "GET", "/api/graph/node?" + urllib.parse.urlencode({"id": args.node}))
    if args.kind:
        kinds = {k.strip() for k in args.kind.split(",")}
        data["neighbours"] = [n for n in data["neighbours"] if n["kind"] in kinds]
    if args.json:
        print(json.dumps(data, indent=2))
        return
    print(_node_line(data["node"]))
    for n in data["neighbours"]:
        note = f"  ({n['note']})" if n["note"] else ""
        print(f"  {n['kind']:12s} {'->' if n['direction'] == 'out' else '<-'} {_node_line(n['node'])}{note}")
    if not data["neighbours"]:
        print("  No connections.")


def cmd_path(args):
    q = {"from": args.start, "to": args.end} | ({"through": args.through} if args.through else {})
    data = _req(args.url, "GET", "/api/graph/path?" + urllib.parse.urlencode(q))
    if args.json:
        print(json.dumps(data, indent=2))
        return
    if not data["found"]:
        print(
            f"No way from {data['from']} to {data['to']}. A way does not lead through a crate, where almost "
            "everything meets; `--through finding,file,pr,lead,crate` allows it."
        )
        return
    for i, n in enumerate(data["nodes"]):
        if i:
            e = data["edges"][i - 1]
            arrow = f"-{e['kind']}->" if e["source"] == data["nodes"][i - 1]["id"] else f"<-{e['kind']}-"
            print(f"    {arrow}" + (f"  ({e['note']})" if e["note"] else ""))
        print(_node_line(n))


def cmd_find_node(args):
    q = _graph_query(args, q=args.word, types=args.types, limit=args.limit)
    rows = _req(args.url, "GET", "/api/graph/search?" + q)
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    for n in rows:
        print(_node_line(n))
    if not rows:
        print("Nothing found.")


# ─────────────────────────── the code index ───────────────────────────

# Seconds between two looks at a load that runs
CODE_POLL = 2.0


def _age(built_at: str) -> str:
    try:
        then = datetime.fromisoformat(built_at.replace("Z", "+00:00"))
        minutes = int((datetime.now(then.tzinfo) - then).total_seconds() // 60)
    except ValueError:
        return "of unknown age"
    for size, unit in ((1440, "day"), (60, "hour"), (1, "minute")):
        if minutes >= size:
            n = minutes // size
            return f"{n} {unit}{'' if n == 1 else 's'} old"
    return "just built"


def _index_line(index: dict) -> str:
    return f"Index of {index['commit'][:10] or 'an unknown commit'}, {_age(index['built_at'])}"


def _place(s: dict) -> str:
    """Where a symbol stands, or where an outside one comes from."""
    return f"[{s['origin']}]" if s["external"] else f"{s['path']}:{s['start']}-{s['end']}"


def _marks(s: dict) -> str:
    """What became of a symbol since another commit, and that it has others like it, which `similar`
    lists, with the score of the most alike of them."""
    alike = f"{s['similar']} similar" if s.get("similar") else ""
    if alike and "similar_score" in s:
        alike += f", {'up to ' if s['similar'] > 1 else ''}{s['similar_score']:.2f}"
    marks = [s.get("change"), alike]
    return f"  ({', '.join(m for m in marks if m)})" if any(marks) else ""


def _changes(x: dict) -> str:
    return ", ".join(f"{x[c]:,} {c}" for c in ("added", "removed", "changed") if x[c]) or "no change"


def _code(args, path: str, heads: dict | None = None, **q):
    """An answer of the code index, of the commit that the arguments name. A name that fits several
    symbols, files or commits ends the program with a list of them."""
    q |= {"commit": getattr(args, "commit", None), "since": getattr(args, "since", None)}
    q = {k: int(v) if isinstance(v, bool) else v for k, v in q.items() if v is not None and v != ""}
    address = f"/api/code/{path}" + (f"?{urllib.parse.urlencode(q)}" if q else "")
    data = _req(args.url, "GET", address, also=(409,), heads=heads)
    if isinstance(data, dict) and "detail" in data:
        if isinstance(data["detail"], str):
            sys.exit(data["detail"])
        _print_candidates(args, data)
    return data


def _symbol_line(s: dict) -> str:
    """One symbol in a line: its id, its place and its signature."""
    return "  ".join(x for x in (s["id"], _place(s), " ".join(s["sig"].split())) if x) + _marks(s)


# What the numbers in a line of `_alike` are
ALIKE = "how alike from 0 to 1 and by which scan, size of what was compared, share of equal text"


def _alike(x: dict) -> str:
    """How alike two symbols are, the scan with the highest score first."""
    by = sorted(x["by"].items(), key=lambda b: -b[1])
    scores = ", ".join(f"{score:.2f} {scan}" for scan, score in by)
    return f"{scores}  {x['lines']} lines  {x['same']:.0%} equal text"


def _similar_line(s: dict) -> str:
    return f"{_alike(s)}  {s['kind']}  {s['id']}  {_place(s)}"


def _pairs_line(current: dict) -> str:
    """How many pairs of similar symbols the index has, or why it has none."""
    if s := current.get("similar"):
        scans = ", ".join(f"{scan} {count:,}" for scan, count in s["by_kind"].items())
        return f"{s['pairs']:,} pairs of similar symbols among {s['symbols']:,} symbols ({scans})."
    why = current.get("similar_note") or (
        "there were no files of them. code-index\\run_similar.ps1 writes them, `cli.py index-similar` loads them."
    )
    return f"No pairs of similar symbols: {why}"


def _scores(s: dict) -> str:
    """What rust-code-analysis says about a function, if the index has it."""
    if not (m := s.get("metrics")):
        return ""
    return f"  [cognitive {m['cognitive']}, cyclomatic {m['cyclomatic']}, ploc {m['ploc']}, mi {m['mi']:g}]"


def _scores_line(current: dict) -> str:
    """Of how many functions the index has scores, or why it has none."""
    if m := current.get("metrics"):
        return f"Scores of {m['symbols']:,} functions."
    why = current.get("metrics_note") or (
        "there were no files of them. code-index\\run_scores.ps1 writes them, `cli.py index-metrics` loads them."
    )
    return f"No scores of functions: {why}"


def _print_candidates(args, answer: dict):
    """A name that fits several symbols or files: which ones, and a non-zero exit code."""
    detail = answer["detail"]
    if args.json:
        print(json.dumps(detail, indent=2))
    else:
        print(detail["message"])
        for s in detail["candidates"]:
            print(f"  {s['kind']:8s} {_symbol_line(s)}" if "kind" in s else f"  {_file_line(s)}")
    sys.exit(1)


def _file_line(f: dict) -> str:
    changes = f"  ({_changes(f['changes'])})" if "changes" in f else ""
    return f"{f['path']}  {f['lines']:,} lines  {f['symbols']:,} symbols{changes}"


def _index_of(heads: dict) -> dict:
    """Which index a list came from, by the headers of the answer."""
    return {"commit": heads.get("x-code-commit", ""), "built_at": heads.get("x-code-built-at", "")}


def cmd_index_code(args):
    row = _req(args.url, "POST", "/api/code/index", {"dir": args.dir})
    if not args.json:
        print(
            f"Loading {row['of']['symbols']:,} symbols and {row['of']['edges']:,} relations of "
            f"{row['commit'][:10] or 'an unknown commit'} (load {row['id']})."
        )
    state, told = "loading", 0
    while not args.no_wait and state == "loading":
        now = _req(args.url, "GET", "/api/code/index")
        found = [("loading", now["loading"]), ("failed", now["failed"]), *(("ready", i) for i in now["indexes"])]
        state, row_now = next(((k, x) for k, x in found if x and x["id"] == row["id"]), (None, None))
        if state is None:
            sys.exit(f"Load {row['id']} is over, and another one came after it.")
        row = row_now
        if state == "loading":
            read, of = sum(row["read"].values()), sum(row["of"].values())
            percent = 100 * read // max(of, 1)
            if percent >= told + 10 and not args.json:
                told = percent
                print(f"  {percent}% ({read:,} of {of:,} lines)", flush=True)
            time.sleep(CODE_POLL)
    if args.json:
        print(json.dumps(row, indent=2))
    if state == "failed":
        sys.exit(f"Load {row['id']} failed, the index in use stays as it was: {row['error']}")
    if args.json:
        return
    if state == "loading":
        print("Not waiting for it: the index in use stays until this one is complete.")
    else:
        print(f"Done, it is in use: {row['counts']['symbols']:,} symbols of scx, the others from outside.")
        print(_pairs_line(row))
        # An index needs none, so only some, or something wrong with them, is worth a line
        if row.get("metrics") or row.get("metrics_note"):
            print(_scores_line(row))
        if not row["default"]:
            newest = now["current"]["commit"][:10]
            print(f"A newer commit is loaded, {newest}: it answers unless `--commit` or `--since` names this one.")


def cmd_index_similar(args):
    heads: dict[str, str] = {}
    q = f"?{urllib.parse.urlencode({'commit': args.commit})}" if args.commit else ""
    similar = _req(args.url, "POST", "/api/code/similar" + q, {"dir": args.dir}, heads=heads)
    if args.json:
        print(json.dumps(similar, indent=2))
    else:
        print(f"{_index_line(_index_of(heads))}: {_pairs_line({'similar': similar})}")


def cmd_index_metrics(args):
    heads: dict[str, str] = {}
    q = f"?{urllib.parse.urlencode({'commit': args.commit})}" if args.commit else ""
    metrics = _req(args.url, "POST", "/api/code/metrics" + q, {"dir": args.dir}, heads=heads)
    if args.json:
        print(json.dumps(metrics, indent=2))
    else:
        print(f"{_index_line(_index_of(heads))}: {_scores_line({'metrics': metrics})}")


def _index_row(i: dict) -> str:
    pairs = i["similar"]["pairs"] if i["similar"] else 0
    parts = (
        i["commit"][:10] or "(no sha)",
        i["commit_date"][:10] or "(no date)",
        f"{i['counts']['symbols']:,} symbols",
        f"{pairs:,} similar pairs",
        f"{i['metrics']['symbols']:,} functions with scores" if i.get("metrics") else "",
        f"index {_age(i['built_at'])}",
        i["commit_subject"],
        "(answers without --commit)" if i["default"] else "",
    )
    return "  ".join(p for p in parts if p)


def cmd_indexes(args):
    rows = _req(args.url, "GET", "/api/code/index")["indexes"]
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    for i in rows:
        print(_index_row(i))
    if not rows:
        print("No code index is loaded: `cli.py index-code` loads one.")


def cmd_drop_index(args):
    row = _req(args.url, "DELETE", "/api/code/index?" + urllib.parse.urlencode({"commit": args.commit}))
    if args.json:
        print(json.dumps(row, indent=2))
    else:
        print(f"Removed: {_index_row(row | {'default': False})}")


def cmd_code_diff(args):
    """How many symbols changed between two commits, which ones, or what changed around one."""
    two = {"from": args.older, "to": args.newer}
    narrow = {"crate": args.crate, "file": args.file, "change": args.change, "kind": args.kind}
    heads: dict[str, str] = {}
    if args.symbol:
        data = _code(args, "diff/symbol", id=args.symbol, **two)
    elif any(narrow.values()):
        data = _code(args, "diff/symbols", heads, limit=args.limit, **narrow, **two)
    else:
        data = _code(args, "diff", **two)
    if args.json:
        print(json.dumps(data, indent=2))
    elif args.symbol:
        s, was = data["to"] or data["from"], data["from"]
        print(f"{data['change'] or 'same text'}: {s['kind']} {_symbol_line(s)}")
        if data["to"] and was and was["sig"] != s["sig"]:
            print(f"  was: {' '.join(was['sig'].split())}")
        for side, word in (("callers", "caller"), ("callees", "callee")):
            for change, sign in (("added", "+"), ("removed", "-")):
                for x in data[side][change]:
                    print(f"  {sign} {word}  {x['kind']} {_symbol_line(x)}")
                if more := data[side]["more"][change]:
                    print(f"  {sign} … {more} more {side}")
            if not (data[side]["added"] or data[side]["removed"]):
                print(f"  the same {side}")
    elif any(narrow.values()):
        print(f"{_index_line(_index_of(heads))}: {len(data)} of {heads['x-total-count']} changes")
        for s in data:
            print(f"{s['change']:8s} {s['kind']:8s} {_symbol_line(s | {'change': ''})}")
            if "sig_was" in s:
                print(f"  was: {' '.join(s['sig_was'].split())}")
    else:
        for word in ("from", "to"):
            i = data[word]
            parts = (i["commit"][:10] or "(no sha)", i["commit_date"][:10], i["commit_subject"])
            print(f"{word:5s}{'  '.join(p for p in parts if p)}")
        print(f"In all: {_changes(data['counts'])}")
        for r in data["crates"]:
            print(f"  {r['crate']}: {_changes(r)}")


def cmd_similar(args):
    """The symbols that are like one, or without a symbol the pairs."""
    filters = {"crate": args.crate, "kind": args.kind, "across": args.across or None, "min": args.min}
    heads: dict[str, str] = {}
    if args.symbol:
        if any(filters.values()) or args.limit:
            sys.exit("--crate, --kind, --across, --min and --limit are for the pairs: use them without a symbol.")
        data = _code(args, "similar", id=args.symbol)
        rows = data["similar"]
    else:
        data = rows = _code(args, "similar", heads, limit=args.limit or 30, **filters)
    if args.json:
        print(json.dumps(data, indent=2))
        return
    if args.symbol:
        s = data["symbol"]
        print(f"{_index_line(data['index'])}: {s['similar']} similar to {s['kind']} {s['id']}  {_place(s)}")
    else:
        print(f"{_index_line(_index_of(heads))}: {len(rows)} of {heads['x-total-count']} pairs")
    if not rows:
        # None in the index at all is another answer than none like this
        asked = (data["index"] if args.symbol else _index_of(heads))["commit"]
        for i in _req(args.url, "GET", "/api/code/index")["indexes"]:
            if i["commit"] == asked and not i["similar"]:
                print(_pairs_line(i))
        return
    print(f"({ALIKE})")
    for r in rows:
        if args.symbol:
            print(_similar_line(r))
        else:
            print(_alike(r))
            for s in (r["a"], r["b"]):
                print(f"  {s['kind']}  {s['id']}  {_place(s)}")


def cmd_symbols(args):
    if not (args.words or args.similar or args.sort):
        sys.exit(
            "Name words to look for, or --similar for all that have a similar symbol, or --sort for the worst by a score."
        )
    heads: dict[str, str] = {}
    q = {"q": " ".join(args.words), "kind": args.kind, "crate": args.crate, "similar": args.similar, "sort": args.sort}
    rows = _code(args, "symbols", heads, limit=args.limit, **q)
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    print(f"{_index_line(_index_of(heads))}: {len(rows)} of {heads['x-total-count']} symbols")
    for s in rows:
        print(f"{s['kind']:8s} {_symbol_line(s)}{_scores(s)}")
    if args.sort and not rows:
        # None in the index at all is another answer than none like this
        for i in _req(args.url, "GET", "/api/code/index")["indexes"]:
            if i["commit"] == _index_of(heads)["commit"] and not i.get("metrics"):
                print(_scores_line(i))


def cmd_crates(args):
    heads: dict[str, str] = {}
    rows = _code(args, "crates", heads, external=args.external)
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    print(f"{_index_line(_index_of(heads))}: {len(rows)} crates")
    width = max((len(r["crate"]) for r in rows), default=0)
    for r in rows:
        changes = f"  ({_changes(r['changes'])})" if "changes" in r else ""
        if r["files"]:
            print(
                f"{r['crate']:{width}s}  {r['files']:>3,} files  {r['lines']:>7,} lines  "
                f"{r['symbols']:>6,} symbols  {r['kinds'].get('fn', 0):>6,} functions{changes}"
            )
        else:
            print(f"{r['crate']:{width}s}  [{r['origin']}]  {r['symbols']:,} symbols{changes}")


def cmd_files(args):
    heads: dict[str, str] = {}
    rows: list[dict] = []
    while True:
        page = _code(args, "files", heads, crate=args.crate, limit=500, offset=len(rows))
        rows += page
        if not page or len(rows) >= int(heads["x-total-count"]):
            break
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    print(f"{_index_line(_index_of(heads))}: {len(rows)} files of {args.crate}")
    for f in rows:
        print(_file_line(f))
    if not rows:
        sys.exit("`cli.py crates` lists the crates that have files.")


def cmd_outline(args):
    data = _code(args, "outline", file=args.file)
    if args.json:
        print(json.dumps(data, indent=2))
        return
    print(f"{_index_line(data['index'])}: {_file_line(data['file'])}")
    owner = ""
    for s in data["symbols"]:
        if s.get("owner", "") != owner:
            owner = s.get("owner", "")
            if owner:
                print(owner)
        sig = " ".join(s["sig"].split())
        # The signature of a variant without fields is its name
        what = f"{s['name']}  {sig}" if sig and sig != s["name"] else s["name"]
        print(f"{'  ' if owner else ''}{s['start']}-{s['end']}  {s['kind']}  {what}{_marks(s)}{_scores(s)}")
    if gone := data.get("removed"):
        print(f"Gone since {args.since}:")
        for s in gone:
            print(f"  {s['kind']}  {_symbol_line(s)}")


def _print_tree(data: dict, sides: tuple[str, ...]):
    """The callers above the symbol, the callees below it, each one step further in than the last. Then
    the symbols that are like it, if the answer has any."""
    names = {"up": "callers", "down": "callees"}
    counts = []
    for side in sides:
        more = data["cut"][side]["more"] + sum(n["more"] for n in data[side])
        counts.append(f"{names[side]}: {len(data[side])} shown" + (f", {more} more" if more else ""))
    print(f"{_index_line(data['index'])}. {'; '.join(counts)}")

    def _row(n: dict, depth: int):
        times = f" x{n['times']}" if n["times"] > 1 else ""
        cut = f"  (+{n['more']} more: {n['why']})" if n["more"] else ""
        print(f"{'  ' * depth}{n['via']}{times} at {n['at']}  {_symbol_line(n)}{cut}")

    def _p(side: str, parent: int, depth: int):
        for n in (n for n in data[side] if n["parent"] == parent and n["depth"] == depth):
            if side == "up":
                _p(side, n["n"], depth + 1)
                _row(n, depth)
            else:
                _row(n, depth)
                _p(side, n["n"], depth + 1)

    def _rest(side: str):
        cut = data["cut"][side]
        if side in sides and cut["more"]:
            print(f"  … {cut['more']} more {names[side]} ({cut['why']})")

    root = data["root"]
    if "up" in sides:
        _p("up", root["n"], 1)
    _rest("up")
    print(f"{root['kind']} {_symbol_line(root)}")
    if "down" in sides:
        _p("down", root["n"], 1)
    _rest("down")
    if similar := data.get("similar"):
        print(f"similar to it ({ALIKE}):")
        for s in similar:
            print(f"  {_similar_line(s)}{_marks(s | {'similar': 0})}")
        if more := data["cut"]["similar"]["more"]:
            print(f"  … {more} more ({data['cut']['similar']['why']}): `cli.py similar` lists them")


def _tree(args, up: int, down: int, sides: tuple[str, ...], kinds: str | None = None, similar: bool = False):
    q = {"id": args.symbol, "up": up, "down": down, "limit": args.limit, "similar": similar}
    data = _code(args, "tree", kinds=kinds, external=not args.no_external, **q)
    if args.json:
        print(json.dumps(data, indent=2))
    else:
        _print_tree(data, sides)


def cmd_tree(args):
    _tree(args, args.up, args.down, ("up", "down"), args.kinds, not args.no_similar)


def cmd_callers(args):
    _tree(args, 1, 0, ("up",))


def cmd_callees(args):
    _tree(args, 0, 1, ("down",))


def cmd_leads(args):
    q = {"status": args.status, "limit": args.limit} | ({"q": args.search} if args.search else {})
    rows = _req(args.url, "GET", "/api/leads?" + urllib.parse.urlencode(q))
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    if not rows:
        print("No leads found.")
        return
    for lead in rows:
        tags = ",".join(lead["suggested_tags"])
        print(f"L-{lead['id']:<4d} [{lead['status']:9s}] ({lead['source']}) [{tags}] {lead['title'][:110]}")
        if args.full:
            print(f"        {lead['summary']}")
            if lead["status_reason"]:
                print(f"        why: {lead['status_reason']}")


def cmd_add_lead(args):
    lead = _req(
        args.url,
        "POST",
        "/api/leads",
        {
            "title": args.title,
            "summary": _text(args.summary) or "",
            "source": args.source,
            "severity": args.severity,
            "baseline_commit": args.commit,
            "suggested_tags": [x.strip() for x in args.tags.split(",") if x.strip()],
            "files": [_parse_file_spec(f) for f in args.file or []],
        },
    )
    print(f"Added L-{lead['id']}: {lead['title']}")


def cmd_ingest_leads(args):
    tools = [t.strip() for t in args.tools.split(",") if t.strip()]
    res = _req(
        args.url,
        "POST",
        "/api/leads/ingest",
        {
            "tools": tools,
            "min_crap": args.min_crap,
            "max_coverage": args.max_coverage,
            "min_cognitive": args.min_cognitive,
            "min_lines": args.min_lines,
            "min_similarity": args.min_similarity,
            "limit_per_tool": args.limit,
        },
    )
    print(f"Ingested {res['created_count']} leads (skipped {res['skipped_existing']} already tracked).")
    if res["left_over"]:
        left = ", ".join(f"{n} {tool}" for tool, n in res["left_over"].items())
        print(f"Not taken yet because of --limit: {left}. Run it again for the next ones.")


def cmd_promote(args):
    body = {}
    if args.tags:
        body["tags"] = [t.strip() for t in args.tags.split(",") if t.strip()]
    if args.bundle:
        body["parent_id"] = _fid(args, args.bundle)
    f = _req(args.url, "POST", f"/api/leads/{args.lead_id}/promote", body)
    print(f"Promoted L-{args.lead_id} -> Finding F{f['id']} (heat={f['heat_score']:.1f})")


def cmd_fold(args):
    f = _req(args.url, "POST", f"/api/leads/{args.lead_id}/fold/{_ref(args.target)}")
    print(f"Folded L-{args.lead_id} into Finding F{f['id']} ({f['file_count']} attached files).")


def cmd_collisions(args):
    rows = _req(args.url, "GET", "/api/collisions")
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    if not rows:
        print("No Lead <-> Finding collisions detected.")
        return
    for r in rows:
        print(f"[{r['reason']}] {r['file_path']} :: L-{r['lead']['id']} ({r['lead']['lines']}) <-> F{r['finding']['id']} ({r['finding']['status']}, {r['finding']['lines']})")


def cmd_bundle(args):
    f = _req(args.url, "POST", f"/api/findings/{_ref(args.bundle_id)}/bundle", {"child_ids": [_fid(args, c) for c in args.child_ids], "merge_files": not args.no_merge_files})
    print(f"Bundle F{f['id']} now has {f['child_count']} sub-findings ({f['file_count']} attached files).")


def cmd_unbundle(args):
    f = _req(args.url, "POST", f"/api/findings/{_ref(args.child_id)}/unbundle")
    print(f"Removed F{f['id']} from parent bundle.")


def cmd_bundles(args):
    roots = _req(args.url, "GET", f"/api/bundles?bundled_only={'true' if args.bundled_only else 'false'}")

    def _p(n, d=0):
        pad = "  " * d + ("└─ " if d else "")
        pr = f" PR#{n['pr_number']}" if n.get("pr_number") else ""
        print(f"{pad}F{n['id']} [{n['status']}, heat={n['heat_score']:.0f}]{pr}: {n['title'][:72]}")
        for c in n.get("children") or []:
            _p(c, d + 1)

    for r in roots:
        _p(r)


PR_FIELDS = """fragment F on PullRequest {
  number title state isDraft changedFiles author { login }
  files(first: 100) { nodes { path } }
  reviewThreads(first: 100) { nodes { isResolved } }
  comments(last: 30) { nodes { author { login } body createdAt } }
  reviews(last: 20) { nodes { author { login } body submittedAt } }
  commits(last: 30) { nodes { commit { message parents { totalCount } statusCheckRollup { state } } } }
}"""
CI = {"SUCCESS": "pass", "FAILURE": "fail", "ERROR": "fail", "PENDING": "pending", "EXPECTED": "pending"}


def _graphql(query: str, repo: str) -> dict:
    owner, name = repo.split("/")
    proc = subprocess.run(
        ["gh", "api", "graphql", "-f", f"query={query}\n{PR_FIELDS}", "-f", f"owner={owner}", "-f", f"name={name}"],
        capture_output=True, text=True, encoding="utf-8",
    )
    if proc.returncode != 0:
        sys.exit(f"GitHub: {proc.stderr.strip()[:300]}")
    return json.loads(proc.stdout)["data"]["repository"]


def _open_prs(repo: str) -> list[dict]:
    out, after = [], "null"
    while True:
        page = _graphql(
            "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {"
            f" pullRequests(states: OPEN, first: 25, after: {after}) {{ nodes {{ ...F }}"
            " pageInfo { hasNextPage endCursor } } } }",
            repo,
        )["pullRequests"]
        out += page["nodes"]
        if not page["pageInfo"]["hasNextPage"]:
            return out
        after = json.dumps(page["pageInfo"]["endCursor"])


def _prs_by_number(repo: str, numbers: list[int]) -> list[dict]:
    parts = [numbers[i : i + 20] for i in range(0, len(numbers), 20)]

    def one(part: list[int]) -> list[dict]:
        fields = " ".join(f"p{n}: pullRequest(number: {n}) {{ ...F }}" for n in part)
        got = _graphql(
            f"query($owner: String!, $name: String!) {{ repository(owner: $owner, name: $name) {{ {fields} }} }}", repo
        )
        return [p for p in got.values() if p]

    with ThreadPoolExecutor(4) as pool:
        return [p for part in pool.map(one, parts) for p in part]


def _all_files(repo: str, pr: dict) -> list[str]:
    files = [n["path"] for n in (pr["files"] or {"nodes": []})["nodes"]]
    if pr["changedFiles"] > len(files):
        proc = subprocess.run(
            ["gh", "api", "--paginate", f"repos/{repo}/pulls/{pr['number']}/files?per_page=100", "--jq", ".[].filename"],
            capture_output=True, text=True, encoding="utf-8",
        )
        if proc.returncode == 0:
            files = proc.stdout.split("\n")
    return [f for f in files if f]


ON_MAIN = re.compile(r"\bon\W{1,3}(?:the\s+)?main\b", re.IGNORECASE)
SHA = re.compile(r"\b[0-9a-f]{7,40}\b")


def landed_commit(pr: dict, maintainers: set[str], subjects: dict[str, str], on_main) -> str:
    """The commit of a closed PR on `main`, or "".

    The maintainers put commits there themselves, close the PR, and write "on main now, as <sha>" or
    "as your commit". A hash is only taken from such a comment and if it really is on `main`;
    without one, the commits of the PR are looked for by their titles, the last one first.
    """
    if pr["state"] == "OPEN":
        return ""
    said = [
        c["body"] for c in pr["comments"]["nodes"]
        if (c["author"] or {}).get("login") in maintainers and ON_MAIN.search(c["body"])
    ]
    if not said and pr["state"] != "MERGED":
        return ""
    for body in reversed(said):
        for sha in SHA.findall(body[ON_MAIN.search(body).start():]):
            full = on_main(sha)
            if full:
                return full
    own = [c["commit"]["message"].split("\n")[0] for c in pr["commits"]["nodes"] if c["commit"]["parents"]["totalCount"] < 2]
    return next((subjects[t] for t in [*reversed(own), pr["title"]] if t in subjects), "")


def _plain_note(body: str) -> str:
    """A comment without the line that says which tool wrote it."""
    lines = [ln for ln in body.strip().splitlines() if not re.search(r"Generated with \[[^\]]+\]\(", ln)]
    return "\n".join(lines).strip()[:1500]


def cmd_sync_github(args):
    if args.auto_done:
        sys.exit(
            "--auto-done is gone: a closed PR does not mean that the finding is fixed. "
            "See `attention`, then use `land ID COMMIT [--left ...]`."
        )
    maintainers = set(args.maintainers.split(","))
    if _git(args.git, "fetch", "-q", "upstream", "main").returncode != 0:
        print(f"! {args.git}: could not fetch {MAIN}, using what is there")
    log = _git(args.git, "log", MAIN, "--format=%H%x09%s")
    if log.returncode != 0:
        sys.exit(f"{args.git} has no {MAIN}. Name a full clone with --git or TRACKER_GIT.")
    subjects: dict[str, str] = {}
    for line in log.stdout.splitlines():
        sha, _, subject = line.partition("\t")
        subjects.setdefault(subject, sha)

    def on_main(sha: str) -> str:
        full = _git(args.git, "rev-parse", "--verify", "-q", f"{sha}^{{commit}}").stdout.strip()
        ok = full and _git(args.git, "merge-base", "--is-ancestor", full, MAIN).returncode == 0
        return full if ok else ""

    known = _req(args.url, "GET", "/api/pulls")
    prs = {p["number"]: p for p in _open_prs(args.repo)}
    # The others that matter: linked ones not yet known to have landed, and those that were open.
    more = [
        p["number"] for p in known
        if p["number"] not in prs and (p["state"] in ("OPEN", "DRAFT") or (p["findings"] and not p["landed_commit"]))
    ]
    prs |= {p["number"]: p for p in _prs_by_number(args.repo, more)}
    with ThreadPoolExecutor(6) as pool:
        files = dict(zip(prs, pool.map(lambda p: _all_files(args.repo, p), prs.values()), strict=True))

    body = []
    for n, p in prs.items():
        words = [(c["createdAt"], c) for c in p["comments"]["nodes"]] + [
            (r["submittedAt"], r) for r in p["reviews"]["nodes"] if r["submittedAt"]
        ]
        last = max(
            (w for w in words if (w[1]["author"] or {}).get("login") in maintainers and w[1]["body"].strip()),
            key=lambda w: w[0], default=None,
        )
        rollup = (p["commits"]["nodes"][-1]["commit"]["statusCheckRollup"] or {}) if p["commits"]["nodes"] else {}
        body.append(
            {
                "number": n,
                "title": p["title"],
                "author": (p["author"] or {}).get("login", ""),
                "state": "DRAFT" if p["state"] == "OPEN" and p["isDraft"] else p["state"],
                "ci": CI.get(rollup.get("state", ""), ""),
                "unresolved": sum(not t["isResolved"] for t in p["reviewThreads"]["nodes"]),
                "maintainer_note": _plain_note(last[1]["body"]) if last else "",
                "maintainer_at": last[0] if last else None,
                "landed_commit": landed_commit(p, maintainers, subjects, on_main),
                "files": files[n],
            }
        )
    res = _req(args.url, "POST", "/api/pulls/sync", body)
    linked = {p["number"] for p in known if p["findings"]}
    print(f"Synced {res['synced']} PRs from {args.repo}, {len(linked & set(prs))} of them linked to findings.")
    for item in res["news"]:
        if item["number"] in linked:
            print(f"  PR #{item['number']}: {', '.join(item['changed'])} changed")
    print("See `attention` for what to do next.")


def cmd_attention(args):
    rows = _req(args.url, "GET", f"/api/attention?include_seen={'true' if args.all else 'false'}")
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    if not rows:
        print("Nothing needs attention.")
    for r in rows:
        pr = f" PR #{r['pr_number']}" if r["pr_number"] else ""
        print(f"F{r['finding_id']} ({r['legacy_id'] or '-'}, {r['status']}){pr}: {r['what']}")
        if r["detail"]:
            print(f"      {' '.join(r['detail'].split())[: None if args.full else 160]}")


def cmd_seen(args):
    for n in args.pr:
        _req(args.url, "POST", f"/api/pulls/{n}/seen")
    print("Hidden until something changes:", ", ".join(f"#{n}" for n in args.pr))


def cmd_clash(args):
    paths = [("path", p.replace("\\", "/")) for p in args.paths]
    rows = _req(args.url, "GET", "/api/pulls/clashes?" + urllib.parse.urlencode(paths))
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    if not rows:
        print("No open PR changes these files (as of the last sync-github).")
    for p in rows:
        print(f"PR #{p['number']} ({p['state']}, {p['author']}): {p['title'][:90]}")
        for f in p["files"][:10]:
            print(f"  - {f}")
        if len(p["files"]) > 10:
            print(f"  ... and {len(p['files']) - 10} more")


def cmd_search(args):
    q = {"q": args.words, "limit": args.limit} | ({"active_only": "true"} if args.active else {})
    rows = _req(args.url, "GET", "/api/findings?" + urllib.parse.urlencode(q))
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    for r in rows:
        prs = _prs(r)
        print(f"F{r['id']:<4d} {r['legacy_id'] or '-':10s} {r['status']:9s} {r['title'][:90]}" + (f" [{prs}]" if prs else ""))
    if not rows:
        print("Nothing found.")


def cmd_stale(args):
    rows = _req(args.url, "GET", "/api/findings?active_only=true&stale_only=true&limit=1000")
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    for r in rows:
        print(f"F{r['id']:<4d} {r['legacy_id'] or '-':10s} checked at {r['last_verified_commit'] or r['baseline_commit'] or '-'}: {r['title'][:70]}")
        for f in r["changed_files"]:
            print(f"  - {f}")
    print(f"{len(rows)} open finding(s) whose files changed. Look again, then `verify ID`.")


def cmd_link_pr(args):
    f = _req(args.url, "POST", f"/api/findings/{_ref(args.id)}/prs",
             {"pr_number": args.pr, "role": args.role, "note": args.note})
    print(f"F{f['id']}: {_prs(f)}")


def cmd_unlink_pr(args):
    f = _req(args.url, "DELETE", f"/api/findings/{_ref(args.id)}/prs/{args.pr}")
    print(f"F{f['id']}: {_prs(f) or 'no PRs'}")


def cmd_claim(args):
    f = _req(args.url, "POST", f"/api/findings/{_ref(args.id)}/claim", {"by": _who(args)})
    print(f"F{f['id']} is yours for 8 hours. Claim it again to go on, `release` it when you stop.")


def cmd_release(args):
    f = _req(args.url, "POST", f"/api/findings/{_ref(args.id)}/release?force={'true' if args.force else 'false'}", {"by": _who(args)})
    print(f"F{f['id']} is free.")


def cmd_note(args):
    f = _req(args.url, "POST", f"/api/findings/{_ref(args.id)}/notes", {"text": _text(args.text), "author": args.by or AGENT})
    print(f"Noted on F{f['id']}.")


def cmd_land(args):
    if _git(args.git, "fetch", "-q", "upstream", "main").returncode != 0:
        print(f"! {args.git}: could not fetch {MAIN}, using what is there")
    full = _git(args.git, "rev-parse", "--verify", "-q", f"{args.commit}^{{commit}}").stdout.strip()
    if not full or _git(args.git, "merge-base", "--is-ancestor", full, MAIN).returncode != 0:
        sys.exit(f"{args.commit} is not on {MAIN}, so nothing was changed")
    f = _req(args.url, "POST", f"/api/findings/{_ref(args.id)}/land", {"commit": full, "remaining": _text(args.left) or ""})
    print(f"F{f['id']} is {f['status']}, on main as {full[:10]}." + (f" Left: {f['remaining']}" if f["remaining"] else ""))


def cmd_verify(args):
    for ref in args.ids:
        f = _req(args.url, "POST", f"/api/findings/{_ref(ref)}/verify")
        print(f"F{f['id']}: checked against {f['last_verified_commit']}")


def cmd_backfill_hashes(args):
    todo = _req(args.url, "GET", "/api/files/unverified")
    got = _git(args.git, "cat-file", "--batch-check", stdin="".join(f"{t['commit']}:{t['file_path']}\n" for t in todo))
    body, missing = [], 0
    for t, line in zip(todo, got.stdout.splitlines(), strict=False):
        parts = line.split()
        if len(parts) == 3 and parts[1] == "blob":
            body.append({"file_id": t["file_id"], "blob": parts[0]})
        else:
            missing += 1
    n = _req(args.url, "POST", "/api/files/hashes", body)["recorded"] if body else 0
    print(f"Recorded {n} files as they were when their finding was checked; {missing} not found at that commit.")


def cmd_attach(args):
    for spec in args.files:
        loc = _parse_file_spec(spec) | ({"symbol": args.symbol} if args.symbol else {})
        _req(args.url, "POST", f"/api/findings/{_ref(args.id)}/files", loc)
    print(f"Attached {len(args.files)} location(s).")


def cmd_dismiss(args):
    for lead in args.lead_ids:
        _req(args.url, "POST", f"/api/leads/{lead}/dismiss", {"reason": args.reason})
    print(f"Dismissed {len(args.lead_ids)} lead(s).")


def cmd_backup(args):
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    data = _req(args.url, "GET", "/api/backup")
    path = out / f"backup-{datetime.now():%Y%m%d-%H%M%S}.json"
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{path} ({sum(len(r) for r in data['tables'].values())} rows)")


def cmd_export(args):
    if args.id:
        with urllib.request.urlopen(f"{args.url.rstrip('/')}/api/export/md/{_ref(args.id)}", timeout=60) as r:
            print(r.read().decode("utf-8"))
        return
    if not args.out:
        sys.exit("Name a finding, or a folder for all of them with --out")
    out = Path(args.out)
    if out.exists() and any(out.iterdir()):
        sys.exit(f"{out} is not empty")
    out.mkdir(parents=True, exist_ok=True)
    files = _req(args.url, "GET", "/api/export/md")
    for name, md in files.items():
        (out / name).write_text(md, encoding="utf-8", newline="\n")
    print(f"Wrote {len(files)} files to {out}")


def cmd_import_md(args):
    r = _req(args.url, "POST", "/api/import/md")
    if r.get("error"):
        sys.exit(r["error"])
    print(f"Created {r['created']}, updated {r['updated']}, skipped {r['skipped']}.")
    if r["conflicts"]:
        print("Changed both here and in the file, so left alone:", ", ".join(r["conflicts"]))


def _find_test_location(repo: Path, test_name: str) -> dict | None:
    """Locate `fn <leaf_name>(` under `repo/crates` for a Rust test path like `trace::tests::foo`."""
    leaf = test_name.split("::")[-1].strip()
    if not leaf or not repo.is_dir():
        return None
    fn_pat = re.compile(rf"\bfn\s+{re.escape(leaf)}\s*\(")
    crates_dir = repo / "crates"
    if not crates_dir.is_dir():
        return None
    for rs in crates_dir.rglob("*.rs"):
        if "target" in rs.parts:
            continue
        try:
            text = rs.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if leaf not in text:
            continue
        for lineno, line in enumerate(text.splitlines(), 1):
            if fn_pat.search(line):
                rel = rs.relative_to(repo).as_posix()
                crate = rs.relative_to(crates_dir).parts[0]
                return {
                    "file_path": rel,
                    "crate_name": crate,
                    "start_line": lineno,
                    "end_line": lineno,
                    "symbol": leaf,
                }
    return None


def cmd_ingest_slow_tests(args):
    """Parse `cargo test` / `cargo llvm-cov` logs for slow tests (`has been running for over 60 seconds`
    or `<name> ... ok <Ns>`) and ingest them as fingerprinted `Lead`s into the tracker."""
    log_path = Path(args.log)
    if not log_path.is_file():
        sys.exit(f"Log file not found: {log_path}")
    repo = Path(args.repo)
    sha_proc = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--short=10", "HEAD"],
        capture_output=True, text=True, encoding="utf-8",
    )
    commit_sha = sha_proc.stdout.strip() if sha_proc.returncode == 0 else ""
    text = log_path.read_text(encoding="utf-8", errors="replace")
    # Strip ANSI escape codes from nextest / cargo output
    clean = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", text)

    slow60_re = re.compile(r"^test\s+(\S+)\s+has been running for over (\d+) seconds", re.MULTILINE)
    timed_re = re.compile(r"^test\s+(\S+)\s+\.\.\.\s+ok\s+<([\d.]+)s>", re.MULTILINE)
    # cargo-nextest format: `PASS [  64.123s] (12/99) scx-blend::lib trace::tests::foo`
    nextest_re = re.compile(
        r"^\s*(?:PASS|FAIL|SLOW)\s+\[\s*>?([\d.]+)s\]\s+(?:\([^)]*\)\s+)?(\S+)\s+(\S+)",
        re.MULTILINE,
    )

    # Deduplicate by (crate_hint, test_name), keeping the highest observed duration
    # (nextest repeats `SLOW [>Ns]` every 30s for the same test).
    found: dict[tuple[str, str], float] = {}
    for m in slow60_re.finditer(clean):
        name, secs = m.group(1), float(m.group(2))
        key = ("", name)
        found[key] = max(found.get(key, 0.0), secs)
    for m in timed_re.finditer(clean):
        name, secs = m.group(1), float(m.group(2))
        if secs >= args.min_seconds:
            key = ("", name)
            found[key] = max(found.get(key, 0.0), secs)
    for m in nextest_re.finditer(clean):
        secs, bin_name, name = float(m.group(1)), m.group(2), m.group(3)
        crate_hint = bin_name.split("::")[0]
        if secs >= args.min_seconds:
            key = (crate_hint, name)
            found[key] = max(found.get(key, 0.0), secs)

    if not found:
        print(f"No slow tests (>= {args.min_seconds}s or >60s warnings) found in {log_path}.")
        return

    suppressed = 0
    regressions = 0
    leads_seen = 0
    for (crate_hint, name), secs in sorted(found.items(), key=lambda kv: -kv[1]):
        loc = _find_test_location(repo, name)
        crate = crate_hint or (loc["crate_name"] if loc else "")
        body = {
            "crate_name": crate,
            "test_name": name,
            "seconds": secs,
            "profile": args.profile,
            "baseline_commit": commit_sha,
            "log_name": log_path.name,
            "file": loc,
        }
        res = _req(args.url, "POST", "/api/test-baselines/observe", body)
        act = res["action"]
        loc_str = f" @ {loc['file_path']}:{loc['start_line']}" if loc else ""
        if act == "suppressed_expected_slow":
            suppressed += 1
            print(f"  [EXPECTED_SLOW <= {res['expected_max_seconds']:.0f}s] {name} ({secs:.1f}s)")
        elif act == "regression_lead":
            regressions += 1
            print(f"  [REGRESSION L-{res['lead_id']}] {name} ({secs:.1f}s){loc_str}")
        else:
            leads_seen += 1
            print(f"  [LEAD L-{res['lead_id']} ({res['lead_status']})] {name} ({secs:.1f}s){loc_str}")
    print(
        f"Processed {len(found)} slow test(s) from {log_path.name}: "
        f"{leads_seen} leads, {regressions} regressions, {suppressed} suppressed (expected_slow)."
    )


def cmd_expect_slow(args):
    body = {"reason": args.reason or ""}
    if args.max_seconds is not None:
        body["max_seconds"] = args.max_seconds
    b = _req(args.url, "POST", f"/api/leads/{args.lead_id}/expect-slow", body)
    print(
        f"Recorded expected_slow baseline #{b['id']} for `{b['test_name']}` "
        f"(<= {b['expected_max_seconds']:.0f}s, {b['profile']}) and dismissed L-{args.lead_id}."
    )


def cmd_baselines(args):
    rows = _req(args.url, "GET", "/api/test-baselines")
    if args.json:
        print(json.dumps(rows, indent=2))
        return
    if not rows:
        print("No slow-test baselines recorded.")
        return
    print(f"{'ID':4s} {'CRATE':16s} {'MAX':>6s} {'LAST':>6s} {'VERDICT':14s} TEST :: REASON")
    for b in rows:
        last = f"{b['last_observed_seconds']:.0f}s" if b["last_observed_seconds"] is not None else "-"
        print(
            f"{b['id']:<4d} {b['crate_name']:16s} {b['expected_max_seconds']:5.0f}s {last:>6s} "
            f"{b['verdict']:14s} {b['test_name']} :: {b['reason']}"
        )


def cmd_bench_runs(args):
    params = {"sort": args.sort, "limit": args.limit}
    if args.commit:
        params["commit_sha"] = args.commit
    if args.suite:
        params["suite"] = args.suite
    if args.mode:
        params["mode"] = args.mode
    rows = _req(args.url, "GET", "/api/bench/runs?" + urllib.parse.urlencode(params))
    if not rows:
        print("No benchmark runs recorded yet.")
        return
    print(f"Top {len(rows)} shapes (commit={rows[0]['commit_sha']}, sorted by {args.sort}):")
    for r in rows:
        upw = f"{r['us_per_work']:.2f}us/w" if r.get("us_per_work") is not None else "-"
        faces = f"{r['faces']}f" if r.get("faces") is not None else "-"
        print(
            f"  {r['wall_ms']:8.1f}ms | work={r['work']:10,d} | {upw:>10s} | {faces:>5s} | "
            f"{r['outcome']:8s} | {r['case_name']} [{r['params_key']}] ({r['mode']})"
        )


def cmd_bench_regressions(args):
    params = {}
    if args.commit:
        params["commit_sha"] = args.commit
    if args.base:
        params["base_commit"] = args.base
    qs = ("?" + urllib.parse.urlencode(params)) if params else ""
    res = _req(args.url, "GET", f"/api/bench/regressions{qs}")
    print(f"Bench diff: {res['base_commit'] or '(none)'} -> {res['commit_sha'] or '(none)'}")
    if not res["regressions"] and not res["improvements"]:
        print("No regressions or significant improvements.")
        return
    if res["regressions"]:
        print(f"REGRESSIONS ({len(res['regressions'])}):")
        for r in res["regressions"]:
            print(
                f"  {r['case_name']} [{r['params_key']}] ({r['mode']}): "
                f"wall {r['base_wall_ms']:.1f} -> {r['wall_ms']:.1f}ms ({r['wall_ratio']:.2f}x) | "
                f"work {r['base_work']:,} -> {r['work']:,} ({r['work_ratio']:.2f}x)"
            )
    if res["improvements"]:
        print(f"IMPROVEMENTS ({len(res['improvements'])}):")
        for r in res["improvements"][:15]:
            print(
                f"  {r['case_name']} [{r['params_key']}] ({r['mode']}): "
                f"wall {r['base_wall_ms']:.1f} -> {r['wall_ms']:.1f}ms ({r['wall_ratio']:.2f}x) | "
                f"work {r['base_work']:,} -> {r['work']:,} ({r['work_ratio']:.2f}x)"
            )


def main():
    for stream in (sys.stdout, sys.stderr):
        # A Windows console may not know every character of a finding.
        stream.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--url", default=DEFAULT_URL)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("next", help="Ranked unblocked findings queue (compact)")
    p.add_argument("--tag")
    p.add_argument("--crate")
    p.add_argument("--by", help="Also show what NAME has claimed (default: TRACKER_AGENT)")
    p.add_argument("--limit", type=int, default=20)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_next)

    p = sub.add_parser("show", help="Show finding detail by #ID or legacy ID")
    p.add_argument("id")
    p.add_argument("--full", action="store_true", help="Print structured write-up sections")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_show)

    p = sub.add_parser("overlaps", help="Show files touched by 2+ findings")
    p.add_argument("file", nargs="?", default=None)
    p.add_argument("--all", action="store_true")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_overlaps)

    p = sub.add_parser("add", help="Create a new Finding (gets next consecutive #ID)")
    p.add_argument("--title", required=True)
    p.add_argument("--tags", default="bug")
    p.add_argument("--status", default="open")
    p.add_argument("--severity", default="medium")
    p.add_argument("--crates", default="")
    p.add_argument("--file", action="append")
    p.add_argument("--advice", default="")
    p.add_argument("--commit", default="")
    p.add_argument("--source", default="manual")
    p.add_argument("--pr", type=int, action="append", help="PR that fixes it (repeatable)")
    p.add_argument("--waits-for", type=int, action="append", dest="waits_for", help="PR it has to wait for (repeatable)")
    p.add_argument("--issue", type=int)
    p.add_argument("--why", default="", help="Reason, needed for the status blocked, wontfix or done")
    p.add_argument("--problem", default="", help="Texts can be given as @file, or - for standard input")
    p.add_argument("--cause", default="")
    p.add_argument("--plan", default="")
    p.add_argument("--verification", default="")
    p.add_argument("--scope-notes", default="", dest="scope_notes")
    p.add_argument("--extra", default="", help="Any other sections, as markdown")
    p.add_argument("--found-during", dest="found_during")
    p.add_argument("--depends-on", dest="depends_on")
    p.add_argument("--blocks", dest="blocks", help="Finding #ID(s) that depend on this new prerequisite (comma-separated)")
    p.add_argument("--reason", default="")
    p.add_argument("--impact", type=int)
    p.add_argument("--confidence", type=int)
    p.add_argument("--effort", type=int)
    p.add_argument("--conflict-risk", type=int, dest="conflict_risk")
    p.add_argument("--maintainer", type=int, dest="maintainer_signal")
    p.set_defaults(func=cmd_add)

    p = sub.add_parser("update", help="Update finding metadata or structured sections")
    p.add_argument("id")
    p.add_argument("--status", choices=("open", "in_review", "partial", "blocked", "done", "wontfix"))
    p.add_argument("--severity", choices=("critical", "high", "medium", "low", "info"))
    p.add_argument("--tags")
    p.add_argument("--crates")
    p.add_argument("--pr", type=int, help="Add a PR that fixes it (other roles: link-pr)")
    p.add_argument("--issue", type=int, dest="issue_number")
    p.add_argument("--why", dest="status_reason", help="Reason for its status, needed for blocked, wontfix and done")
    p.add_argument("--left", dest="remaining", help="What is left to do")
    p.add_argument("--scope-notes", dest="scope_notes")
    p.add_argument("--extra", dest="extra_md", help="Any other sections, as markdown")
    p.add_argument("--revision", type=int, dest="expected_revision", help="Refuse if somebody changed it since this revision")
    p.add_argument("--verified-commit", dest="verified_commit")
    p.add_argument("--advice")
    p.add_argument("--title")
    p.add_argument("--problem")
    p.add_argument("--cause")
    p.add_argument("--plan")
    p.add_argument("--verification")
    p.set_defaults(func=cmd_update)

    p = sub.add_parser("rank", help="Set Heat attributes (1-5; maintainer 0-5)")
    p.add_argument("id")
    p.add_argument("--impact", type=int)
    p.add_argument("--confidence", type=int)
    p.add_argument("--effort", type=int)
    p.add_argument("--conflict-risk", type=int, dest="conflict_risk")
    p.add_argument("--maintainer", type=int, dest="maintainer_signal")
    p.add_argument("--reason", default="")
    p.set_defaults(func=cmd_rank)

    p = sub.add_parser("relate", help="Add typed relation between two findings")
    p.add_argument("from_id")
    p.add_argument("kind", choices=("depends_on", "found_during", "overlaps", "folded_into", "supersedes", "related"))
    p.add_argument("to_id")
    p.add_argument("--reason", default="")
    p.set_defaults(func=cmd_relate)

    p = sub.add_parser("deps", help="Print full recursive dependency tree and execution order for a finding")
    p.add_argument("id")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_deps)

    node_help = "F119 (finding), L-5 (lead), PR2560, file:PATH or crate:NAME"
    p = sub.add_parser("graph", help="What is around a node of the graph, or how large the whole map is")
    p.add_argument("node", nargs="?", help=node_help)
    p.add_argument("--depth", type=int, default=1, help="Steps away from the node, 1 to 4 (default 1)")
    p.add_argument("--types", help="Only these kinds of node: finding,file,crate,pr,lead")
    p.add_argument("--kinds", help="Only these kinds of edge, e.g. touches,changes,depends_on")
    p.add_argument("--status", help="Without a node: findings of these statuses, or `all` (default: the unfinished)")
    p.add_argument("--files", choices=["shared", "all", "none"], help="Without a node: files that two findings share (default), all, or none")
    p.add_argument("--clashes", action="store_true", help="Without a node: also the open PRs of anybody on files of findings")
    p.add_argument("--limit", type=int, help="At most this many nodes")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_graph)

    p = sub.add_parser("neighbors", help="One node of the graph with everything one step away")
    p.add_argument("node", help=node_help)
    p.add_argument("--kind", help="Only these kinds of edge, with commas")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_neighbors)

    p = sub.add_parser("path", help="The shortest way between two nodes of the graph")
    p.add_argument("start", help=node_help)
    p.add_argument("end")
    p.add_argument("--through", help="Kinds of node the way may lead through (default: all but crate)")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_path)

    p = sub.add_parser("find-node", help="Nodes of the graph by a word in their id, name or title")
    p.add_argument("word")
    p.add_argument("--types", help="Only these kinds of node: finding,file,crate,pr,lead")
    p.add_argument("--limit", type=int)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_find_node)

    symbol_help = "An id, or a name or the end of an id if that fits one symbol only (close_end, ends::close_end)"
    external_help = "Without symbols of the standard library, of other crates, and those a derive or macro wrote"
    # Every question about the code can name its commit, and some a second one to compare with
    of_commit = argparse.ArgumentParser(add_help=False)
    of_commit.add_argument(
        "--commit", help="Of this commit: 4 characters or more of its sha (`indexes` lists them; default: the newest)"
    )
    since_commit = argparse.ArgumentParser(add_help=False, parents=[of_commit])
    since_commit.add_argument("--since", help="Mark what was added and what changed since this commit")

    p = sub.add_parser("indexes", help="The commits whose code index is loaded, the newest first")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_indexes)

    p = sub.add_parser("drop-index", help="Remove the code index of a commit")
    p.add_argument("commit", help="4 characters or more of its sha")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_drop_index)

    p = sub.add_parser(
        "code-diff",
        help="What changed in the code between two commits: counts for each crate, or the symbols with --crate, "
        "--file, --change or --kind, or the callers and callees of one symbol that came and went",
    )
    p.add_argument("--from", dest="older", help="The older commit (default: the one before --to)")
    p.add_argument("--to", dest="newer", help="The newer commit (default: the newest)")
    p.add_argument("--symbol", help=symbol_help)
    p.add_argument("--crate", help="Only these crates, with commas")
    p.add_argument("--file", help="Only this file, by its path or the end of it")
    p.add_argument("--change", help="Only these, with commas: added,removed,changed")
    p.add_argument("--kind", help="Only these kinds of symbol, with commas")
    p.add_argument("--limit", type=int, default=100, help="At most this many symbols (default 100, at most 500)")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_code_diff)

    p = sub.add_parser("index-code", help="Load the files of the tool `code-index` as the new code index")
    p.add_argument("--dir", default="code-index", help="Folder under the reports (default code-index)")
    p.add_argument("--no-wait", action="store_true", help="Do not wait until it is loaded")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_index_code)

    p = sub.add_parser("index-similar", help="Load the pairs of similar symbols (code-index\\run_similar.ps1) anew")
    p.add_argument("--dir", default="code-index", help="Folder under the reports (default code-index)")
    p.add_argument("--commit", help="Into the index of this commit (default: the one that the files belong to)")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_index_similar)

    p = sub.add_parser("index-metrics", help="Load the scores of functions (code-index\\run_scores.ps1) anew")
    p.add_argument("--dir", default="code-index", help="Folder under the reports (default code-index)")
    p.add_argument("--commit", help="Into the index of this commit (default: the one that the files belong to)")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_index_metrics)

    p = sub.add_parser(
        "similar",
        parents=[of_commit],
        help="The symbols that are like one, the most alike first; without a symbol the pairs of the index",
        description=f"The numbers of a line: {ALIKE}. `semantic`: how alike a model finds the two; `token`: the "
        "share of the smaller one's lines that a run of equal tokens covers. Much equal text is a copy, little "
        "is two that do alike things. The options narrow the pairs.",
    )
    p.add_argument("symbol", nargs="?", help=symbol_help)
    p.add_argument("--crate", help="Pairs with a symbol of these crates, with commas")
    p.add_argument("--kind", choices=["semantic", "token"], help="Pairs that this scan found")
    p.add_argument("--across", action="store_true", help="Pairs across two crates")
    p.add_argument("--min", type=float, help="At least this much alike, 0 to 1")
    p.add_argument("--limit", type=int, help="At most this many pairs (default 30)")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_similar)

    p = sub.add_parser(
        "symbols",
        parents=[since_commit],
        help="Symbols of the code by words of their id, by crate, or by a pasted id",
    )
    p.add_argument(
        "words",
        nargs="*",
        help="Beginnings of words of the crate, modules, type and name (num point3), or with `::` or `-` "
        "a part of the id as it is written (scx-num, vector3d::Point3)",
    )
    p.add_argument("--kind", help="Only these, with commas: fn,struct,enum,trait,type,const,static,mod,macro,variant,...")
    p.add_argument("--crate", help="Only these crates, with commas")
    p.add_argument("--similar", action="store_true", help="Only those that have a similar symbol; needs no words")
    p.add_argument(
        "--sort",
        choices=["cognitive", "cyclomatic", "ploc", "mi"],
        help="Only functions with scores, the worst by this one first (the lowest mi); needs no words",
    )
    p.add_argument("--limit", type=int, default=30)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_symbols)

    p = sub.add_parser(
        "crates", parents=[since_commit], help="The crates of the code index, with their files, lines and symbols"
    )
    p.add_argument("--external", action="store_true", help="Also the standard library and the registry crates")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_crates)

    p = sub.add_parser("files", parents=[since_commit], help="The files of a crate, with their lines and symbols")
    p.add_argument("crate", help="A crate (scx-num), or several with commas")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_files)

    p = sub.add_parser(
        "outline",
        parents=[since_commit],
        help="Every symbol of a file with its lines and signature: read it before the file",
    )
    p.add_argument("file", help="The path, or the end of it if that fits one file only (vector3d.rs, sweep/ends.rs)")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_outline)

    p = sub.add_parser(
        "tree",
        parents=[since_commit],
        help="What refers to a symbol (above it) and what it refers to (below it)",
    )
    p.add_argument("symbol", help=symbol_help)
    p.add_argument("--up", type=int, default=2, help="Steps towards the callers, 0 to 10 (default 2)")
    p.add_argument("--down", type=int, default=2, help="Steps towards the callees, 0 to 10 (default 2)")
    p.add_argument("--kinds", help="Only these relations, with commas: calls,uses,implements")
    p.add_argument("--limit", type=int, default=25, help="At most this many below one symbol (default 25)")
    p.add_argument("--no-external", action="store_true", help=external_help)
    p.add_argument("--no-similar", action="store_true", help="Without the symbols that are like it")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_tree)

    for name, func, text in (
        ("callers", cmd_callers, "What refers to a symbol, one step"),
        ("callees", cmd_callees, "What a symbol refers to, one step"),
    ):
        p = sub.add_parser(name, parents=[of_commit], help=text)
        p.add_argument("symbol", help=symbol_help)
        p.add_argument("--limit", type=int, default=100)
        p.add_argument("--no-external", action="store_true", help=external_help)
        p.add_argument("--json", action="store_true")
        p.set_defaults(func=func)

    p = sub.add_parser("leads", help="List leads")
    p.add_argument("search", nargs="?", help="Words in the title, the summary or a path")
    p.add_argument("--status", default="new")
    p.add_argument("--full", action="store_true")
    p.add_argument("--limit", type=int, default=50)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_leads)

    p = sub.add_parser("add-lead", help="Note something seen beside the current work as a Lead")
    p.add_argument("--title", required=True)
    p.add_argument("--summary", default="", help="What was seen and how it is known; @file.md reads a file")
    p.add_argument("--file", action="append", help="path:12-40, can be repeated")
    p.add_argument("--tags", default="")
    p.add_argument("--severity", default="medium", choices=["critical", "high", "medium", "low", "info"])
    p.add_argument("--commit", default="", help="The commit of main that was looked at")
    p.add_argument("--source", default="manual")
    p.set_defaults(func=cmd_add_lead)

    p = sub.add_parser("ingest-leads", help="Ingest cargo-crap/rca/jscpd hits as Leads")
    p.add_argument("--tools", default="crap,rca,jscpd")
    p.add_argument("--min-crap", type=float, default=30.0)
    p.add_argument("--max-coverage", type=float, default=100.0, help="Only ingest CRAP hits with coverage strictly below this %%")
    p.add_argument("--min-cognitive", type=float, default=25.0)
    p.add_argument("--min-lines", type=int, default=20)
    p.add_argument("--min-similarity", type=float, default=0.9, help="For copies by meaning, 0 to 1")
    p.add_argument("--limit", type=int, default=30)
    p.set_defaults(func=cmd_ingest_leads)

    p = sub.add_parser("promote", help="Promote Lead L-<id> to a new Finding #<id>")
    p.add_argument("lead_id", type=int)
    p.add_argument("--tags")
    p.add_argument("--bundle", help="Optional parent PR Bundle #ID")
    p.set_defaults(func=cmd_promote)

    p = sub.add_parser("fold", help="Fold Lead L-<id> into an existing Finding (#ID or legacy ID)")
    p.add_argument("lead_id", type=int)
    p.add_argument("target")
    p.set_defaults(func=cmd_fold)

    p = sub.add_parser("collisions", help="List new Leads colliding with active Findings")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_collisions)

    p = sub.add_parser("bundle", help="Attach sub-findings (#IDs) to a parent PR Bundle")
    p.add_argument("bundle_id")
    p.add_argument("child_ids", nargs="+")
    p.add_argument("--no-merge-files", action="store_true")
    p.set_defaults(func=cmd_bundle)

    p = sub.add_parser("unbundle", help="Remove a sub-finding from its parent PR Bundle")
    p.add_argument("child_id")
    p.set_defaults(func=cmd_unbundle)

    p = sub.add_parser("bundles", help="Print PR Bundles tree")
    p.add_argument("--bundled-only", action="store_true")
    p.set_defaults(func=cmd_bundles)

    p = sub.add_parser("sync-github", help="Read all open and all linked PRs with gh. Never changes a status")
    p.add_argument("--repo", default="tangency-labs/scx")
    p.add_argument("--git", default=DEFAULT_GIT, help="Full clone that decides what is on main")
    p.add_argument("--maintainers", default="brett19")
    p.add_argument("--auto-done", action="store_true", help=argparse.SUPPRESS)
    p.set_defaults(func=cmd_sync_github)

    p = sub.add_parser("attention", help="What to act on: CI, reviews, maintainers, landed PRs, lapsed claims")
    p.add_argument("--all", action="store_true", help="Also what was marked as seen")
    p.add_argument("--full", action="store_true", help="Whole comments")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_attention)

    p = sub.add_parser("seen", help="Hide the news of a PR until something changes there")
    p.add_argument("pr", type=int, nargs="+")
    p.set_defaults(func=cmd_seen)

    p = sub.add_parser("clash", help="Open PRs of anybody that change these files (folder: end with /)")
    p.add_argument("paths", nargs="+")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_clash)

    p = sub.add_parser("search", help="Search all texts, files, notes and PR numbers")
    p.add_argument("words")
    p.add_argument("--active", action="store_true", help="Without done and wontfix")
    p.add_argument("--limit", type=int, default=30)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_search)

    p = sub.add_parser("stale", help="Open findings whose files changed since they were checked")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_stale)

    p = sub.add_parser("link-pr", help="Add a PR to a finding, or change its role")
    p.add_argument("id")
    p.add_argument("role", choices=("fixes", "waits_for", "related"))
    p.add_argument("pr", type=int)
    p.add_argument("--note")
    p.set_defaults(func=cmd_link_pr)

    p = sub.add_parser("unlink-pr", help="Take a PR away from a finding")
    p.add_argument("id")
    p.add_argument("pr", type=int)
    p.set_defaults(func=cmd_unlink_pr)

    p = sub.add_parser("claim", help="Take a finding for 8 hours, so that no other agent starts on it")
    p.add_argument("id")
    p.add_argument("--by")
    p.set_defaults(func=cmd_claim)

    p = sub.add_parser("release", help="Give a claimed finding back")
    p.add_argument("id")
    p.add_argument("--by")
    p.add_argument("--force", action="store_true", help="Also if somebody else has it")
    p.set_defaults(func=cmd_release)

    p = sub.add_parser("note", help="Add a progress note")
    p.add_argument("id")
    p.add_argument("text", help="The text, @file, or - for standard input")
    p.add_argument("--by")
    p.set_defaults(func=cmd_note)

    p = sub.add_parser("land", help="The fix is on main: done, or partial with --left")
    p.add_argument("id")
    p.add_argument("commit")
    p.add_argument("--left", help="What the commit does not cover")
    p.add_argument("--git", default=DEFAULT_GIT)
    p.set_defaults(func=cmd_land)

    p = sub.add_parser("verify", help="Note that findings were checked against the current repo/")
    p.add_argument("ids", nargs="+")
    p.set_defaults(func=cmd_verify)

    p = sub.add_parser("backfill-hashes", help="Look up files at the commit their finding was checked at")
    p.add_argument("--git", default=DEFAULT_GIT)
    p.set_defaults(func=cmd_backfill_hashes)

    p = sub.add_parser("attach", help="Add file locations (path:start-end) to a finding")
    p.add_argument("id")
    p.add_argument("files", nargs="+")
    p.add_argument("--symbol")
    p.set_defaults(func=cmd_attach)

    p = sub.add_parser("dismiss", help="Dismiss leads, with the reason")
    p.add_argument("lead_ids", type=int, nargs="+")
    p.add_argument("--reason", required=True)
    p.set_defaults(func=cmd_dismiss)

    p = sub.add_parser("backup", help="Write everything to one JSON file")
    p.add_argument("--out", default=str(HERE / "backups"))
    p.set_defaults(func=cmd_backup)

    p = sub.add_parser("export", help="One finding as markdown, or all of them into an empty folder")
    p.add_argument("id", nargs="?")
    p.add_argument("--out")
    p.set_defaults(func=cmd_export)

    p = sub.add_parser("import-md", help="Take over new and changed markdown files. Never overwrites an edit made here")
    p.set_defaults(func=cmd_import_md)

    p = sub.add_parser("ingest-slow-tests", help="Ingest slow tests (>60s warnings / timed runs) from a cargo log as Leads")
    p.add_argument("--log", required=True, help="Path to saved cargo test / llvm-cov log")
    p.add_argument("--repo", default=str(HERE.parent / "repo"))
    p.add_argument("--profile", default="llvm-cov")
    p.add_argument("--min-seconds", type=float, default=30.0)
    p.set_defaults(func=cmd_ingest_slow_tests)

    p = sub.add_parser("expect-slow", help="Mark a slow-test Lead as expected_slow in test_baselines and dismiss it")
    p.add_argument("lead_id", type=int)
    p.add_argument("--max-seconds", type=float, default=None, help="Regression ceiling in seconds (default 1.5x observed)")
    p.add_argument("--reason", default="")
    p.set_defaults(func=cmd_expect_slow)

    p = sub.add_parser("baselines", help="List known slow-test baselines")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_baselines)

    p = sub.add_parser("bench-runs", help="Show slowest benchmark shapes from the latest (or specified) commit")
    p.add_argument("--commit")
    p.add_argument("--suite")
    p.add_argument("--mode", choices=["prove", "sample"])
    p.add_argument("--sort", default="wall_ms", choices=["wall_ms", "work", "us_per_work", "ms_per_face"])
    p.add_argument("--limit", type=int, default=30)
    p.set_defaults(func=cmd_bench_runs)

    p = sub.add_parser("bench-regressions", help="Compare shape benchmark runs between two commits")
    p.add_argument("--commit")
    p.add_argument("--base")
    p.set_defaults(func=cmd_bench_regressions)

    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
