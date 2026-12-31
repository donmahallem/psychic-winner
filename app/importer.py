"""Structured Markdown importer (for legacy `solidcraft_scx_findings/*.md`) and PR-style exporter."""

from pathlib import Path
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from .links import set_link
from .models import (
    Finding,
    FindingCrate,
    FindingEvent,
    FindingFile,
    FindingRelation,
    FindingTag,
)
from .schema import ISSUE_IN_TEXT, links_from_text, md_digest

TOPIC_TO_TAG = {
    "bugs": "bug",
    "dups": "clone",
    "perf": "perf",
    "feat": "feat",
    "debt": "debt",
}

FILENAME_RE = re.compile(
    r"^(?P<topic>bugs|dups|perf|feat|debt)-(?P<num>\d{4})-(?P<slug>.+?)(?:\.(?P<marker>done|partial|wontfix))?\.md$"
)
TITLE_RE = re.compile(r"^#\s+(?:[a-z]+-\d+:\s*)?(?P<title>.+)$", re.MULTILINE)
META_RE = re.compile(r"^-\s+\*\*(?P<key>[^*:]+):?\*\*:?\s*(?P<val>.+)$", re.MULTILINE)
SECTION_RE = re.compile(r"^##\s+(.+?)\s*$", re.MULTILINE)
FILE_LOC_RE = re.compile(
    r"`?(?P<path>(?:crates/scx-[a-z0-9-]+|xtask)/[A-Za-z0-9_./-]+\.rs)(?::(?P<sline>\d+)(?:-(?P<eline>\d+))?)?`?"
)
CRATE_NAME_RE = re.compile(r"\bscx-[a-z0-9-]+\b|\bxtask\b")
FINDING_REF_RE = re.compile(r"\b(?:bugs|dups|perf|feat|debt)-\d{4}\b")
SHA_RE = re.compile(r"`?([0-9a-f]{7,40})`?")


# Which field a `## Heading` belongs to: the first whose words occur in it.
SECTION_FIELDS = (
    ("problem", ("problem", "motivation", "summary")),
    ("cause", ("cause", "what the code shows", "analysis", "root")),
    ("plan", ("remediation", "proposed", "fix", "plan", "consolidation")),
    ("verification", ("verification", "test", "check")),
    ("scope_notes", ("consideration", "scope", "risk", "review", "note", "caveat")),
)
# Lines of the head that have a field of their own and fit into it whole.
HEAD_FIELDS = {"id", "topic", "severity", "baseline commit", "crates affected"}


def _field_of(heading: str) -> str | None:
    # A verification plan is about checking, although it says "plan".
    low = heading.lower()
    if "verification" in low:
        return "verification"
    return next((f for f, words in SECTION_FIELDS if any(w in low for w in words)), None)


def _sections(md: str) -> list[tuple[str, str]]:
    matches = list(SECTION_RE.finditer(md))
    ends = [m.start() for m in matches[1:]] + [len(md)]
    return [(m.group(1).strip(), md[m.end() : end].strip()) for m, end in zip(matches, ends, strict=False)]


def extract_sections(md: str) -> dict[str, str]:
    """Split markdown `## Heading` blocks into structured PR-aligned fields."""
    out = {f: "" for f, _ in SECTION_FIELDS}
    for heading, body in _sections(md):
        field = _field_of(heading)
        if body and field:
            out[field] = (out[field] + "\n\n" + body).strip()
    return out


def extra_sections(md: str) -> str:
    """Everything `extract_sections` and the other fields leave out, so that nothing gets lost."""
    first = SECTION_RE.search(md)
    head = md[: first.start()] if first else md
    kept = []
    for line in head.splitlines():
        m = META_RE.match(line)
        if line.startswith("# ") or (m and m.group("key").strip().lower() in HEAD_FIELDS):
            continue
        kept.append(line)
    parts = []
    if "".join(kept).strip():
        parts.append("## Details\n\n" + "\n".join(kept).strip())
    parts += [f"## {h}\n\n{body}" for h, body in _sections(md) if body and not _field_of(h)]
    return "\n\n".join(parts)


def _norm_status(raw: str, marker: str | None) -> str:
    if marker in ("done", "partial", "wontfix"):
        return marker
    low = raw.lower()
    if "done" in low or "landed" in low or "merged" in low:
        return "done"
    if "wontfix" in low or "won't fix" in low or "closed" in low:
        return "wontfix"
    if "partial" in low:
        return "partial"
    if "in review" in low or "in_review" in low or "pr #" in low:
        return "in_review"
    if "blocked" in low:
        return "blocked"
    return "open"


def _norm_severity(raw: str) -> str:
    low = raw.lower()
    for s in ("critical", "high", "medium", "low", "info"):
        if s in low:
            return s
    return "medium"


def _crate_from_path(path: str) -> str:
    parts = path.replace("\\", "/").split("/")
    if len(parts) >= 2 and parts[0] == "crates":
        return parts[1]
    if parts and parts[0] == "xtask":
        return "xtask"
    return ""


def parse_finding_md(path: Path) -> dict | None:
    m = FILENAME_RE.match(path.name)
    if not m:
        return None
    topic = m.group("topic")
    legacy_id = f"{topic}-{m.group('num')}"
    marker = m.group("marker")
    text = path.read_text(encoding="utf-8", errors="replace")

    tm = TITLE_RE.search(text)
    title = tm.group("title").strip() if tm else m.group("slug").replace("-", " ")

    meta: dict[str, str] = {}
    for mm in META_RE.finditer(text[:2500]):
        meta[mm.group("key").strip().lower()] = mm.group("val").strip()

    status = _norm_status(meta.get("status", ""), marker)
    severity = _norm_severity(meta.get("severity", "medium"))
    advice = meta.get("advice", "")[:250]
    source = meta.get("source", "manual")[:120]
    upstream = ""
    if "upstream target crate" in meta:
        cm = CRATE_NAME_RE.search(meta["upstream target crate"])
        upstream = cm.group(0) if cm else ""

    sha = ""
    if "baseline commit" in meta:
        sm = SHA_RE.search(meta["baseline commit"])
        sha = sm.group(1) if sm else ""

    # Only the status line says which PR did the work. Others are named for all kinds of reasons.
    prs = links_from_text(status, None, text)

    issue_num = None
    im = ISSUE_IN_TEXT.search(title + " " + meta.get("status", ""))
    if im:
        issue_num = int(im.group(1) or im.group(2))

    crates: set[str] = set()
    for key in ("crates affected", "upstream target crate"):
        if key in meta:
            crates.update(CRATE_NAME_RE.findall(meta[key]))

    seen_locs: set[tuple[str, int | None, int | None]] = set()
    files: list[dict] = []
    for fm in FILE_LOC_RE.finditer(text):
        fpath = fm.group("path")[:255]
        sline = int(fm.group("sline")) if fm.group("sline") else None
        eline = int(fm.group("eline")) if fm.group("eline") else sline
        key = (fpath, sline, eline)
        if key in seen_locs:
            continue
        seen_locs.add(key)
        cname = _crate_from_path(fpath)
        if cname:
            crates.add(cname)
        files.append(
            {
                "file_path": fpath,
                "crate_name": cname,
                "start_line": sline,
                "end_line": eline,
                "symbol": "",
                "note": "",
            }
        )

    sections = extract_sections(text)
    refs = sorted(set(FINDING_REF_RE.findall(text)) - {legacy_id})
    tag = TOPIC_TO_TAG.get(topic, topic)
    return {
        "legacy_id": legacy_id,
        "tags": [tag],
        "title": title[:250],
        "status": status,
        "severity": severity,
        "advice": advice,
        "baseline_commit": sha,
        "source": source,
        "upstream_crate": upstream,
        "prs": prs,
        "issue_number": issue_num,
        "source_md_file": path.name[:250],
        "problem": sections["problem"],
        "cause": sections["cause"],
        "plan": sections["plan"],
        "verification": sections["verification"],
        "scope_notes": sections["scope_notes"],
        "extra_md": extra_sections(text),
        "notes_md": text,
        "crates": sorted(crates),
        "files": files,
        "refs": refs,
    }


FIELDS = (
    "title",
    "status",
    "severity",
    "advice",
    "baseline_commit",
    "source",
    "upstream_crate",
    "issue_number",
    "source_md_file",
    "problem",
    "cause",
    "plan",
    "verification",
    "scope_notes",
    "extra_md",
    "notes_md",
)


def import_markdown_dir(db: Session, findings_dir: Path, overwrite: bool = False) -> dict:
    """Take over findings from markdown files. The tracker is the main copy, so:

    - a file that did not change since its last import is skipped,
    - a changed file updates a finding that nobody edited here,
    - if both changed, the finding is kept and named in `conflicts` (unless `overwrite`).
    """
    if not findings_dir.is_dir():
        return {"error": f"Directory not found: {findings_dir}", "created": 0, "updated": 0}

    parsed = []
    for p in sorted(findings_dir.glob("*.md")):
        if p.name.lower() == "readme.md":
            continue
        item = parse_finding_md(p)
        if item:
            parsed.append(item)

    created = 0
    updated = 0
    skipped = 0
    conflicts: list[str] = []
    all_refs: list[tuple[str, str]] = []

    for item in parsed:
        existing = db.scalar(select(Finding).where(Finding.legacy_id == item["legacy_id"]))
        digest = md_digest(item["notes_md"])
        if existing and not overwrite:
            same = existing.md_hash == digest
            if same or existing.md_revision != existing.revision:
                skipped += 1
                if not same:
                    conflicts.append(item["legacy_id"])
                continue

        if existing:
            f = existing
            for k in FIELDS:
                setattr(f, k, item[k])
            f.tags.clear()
            f.crates.clear()
            f.files.clear()
            f.revision += 1
            db.flush()
            f.events.append(
                FindingEvent(event_type="imported", summary=f"Updated from {item['source_md_file']}"[:255])
            )
            updated += 1
        else:
            f = Finding(legacy_id=item["legacy_id"], revision=1, **{k: item[k] for k in FIELDS})
            db.add(f)
            db.flush()
            f.events.append(
                FindingEvent(
                    event_type="imported",
                    summary=f"Imported from {item['source_md_file']} ({item['legacy_id']})"[:255],
                )
            )
            created += 1
        f.md_hash = digest
        f.md_revision = f.revision
        for number, role in item["prs"].items():
            set_link(db, f, number, role)

        for t in item["tags"]:
            f.tags.append(FindingTag(tag=t))
        for c in item["crates"]:
            f.crates.append(FindingCrate(crate_name=c))
        for loc in item["files"]:
            f.files.append(FindingFile(**loc))
        for r in item["refs"]:
            all_refs.append((item["legacy_id"], r))

    db.flush()

    legacy_map = {
        lid: fid
        for lid, fid in db.execute(
            select(Finding.legacy_id, Finding.id).where(Finding.legacy_id.is_not(None))
        ).all()
    }
    rel_added = 0
    for from_lid, to_lid in all_refs:
        fid_a = legacy_map.get(from_lid)
        fid_b = legacy_map.get(to_lid)
        if not fid_a or not fid_b or fid_a == fid_b:
            continue
        exists = db.scalar(
            select(FindingRelation.id).where(
                FindingRelation.from_id == fid_a,
                FindingRelation.to_id == fid_b,
                FindingRelation.kind == "related",
            )
        )
        if not exists:
            db.add(
                FindingRelation(
                    from_id=fid_a,
                    to_id=fid_b,
                    kind="related",
                    reason="Referenced in finding markdown",
                )
            )
            rel_added += 1

    db.commit()
    return {
        "created": created,
        "updated": updated,
        "skipped": skipped,
        "conflicts": conflicts,
        "relations_added": rel_added,
        "total_scanned": len(parsed),
    }


def export_finding_md(f: Finding) -> str:
    tags = ", ".join(f"`{t.tag}`" for t in f.tags) or "—"
    crates = ", ".join(f"`{c.crate_name}`" for c in f.crates) or "—"
    legacy = f" (legacy `{f.legacy_id}`)" if f.legacy_id else ""
    lines = [
        f"# Finding #{f.id}{legacy}: {f.title}",
        "",
        f"- **Status:** `{f.status}`",
        *(
            f"- **PR:** #{ln.pr_number} ({ln.role.replace('_', ' ')})" + (f": {ln.note}" if ln.note else "")
            for ln in f.pr_links
        ),
        *([f"- **Issue:** #{f.issue_number}"] if f.issue_number else []),
        *([f"- **Landed as:** `{f.landed_commit}`"] if f.landed_commit else []),
        *([f"- **Why:** {f.status_reason}"] if f.status_reason else []),
        *([f"- **Left:** {f.remaining}"] if f.remaining else []),
        *([f"- **Advice:** {f.advice}"] if f.advice else []),
        f"- **Severity:** {f.severity}",
        f"- **Tags:** {tags}",
        f"- **Crates:** {crates}",
        f"- **Baseline Commit:** `{f.baseline_commit}`" if f.baseline_commit else "- **Baseline Commit:** —",
        "",
    ]
    for heading, content in (
        ("Problem / Motivation", f.problem),
        ("Root Cause / Analysis", f.cause),
        ("Remediation / Plan", f.plan),
        ("Verification & Tests", f.verification),
        ("Out of Scope / Caveats", f.scope_notes),
    ):
        if content.strip():
            lines.extend([f"## {heading}", "", content.strip(), ""])
    if f.extra_md.strip():
        lines.extend([f.extra_md.strip(), ""])
    if f.files:
        lines.extend(["## Attached Locations", ""])
        for loc in f.files:
            span = ""
            if loc.start_line is not None:
                span = f":{loc.start_line}" + (
                    f"-{loc.end_line}" if loc.end_line and loc.end_line != loc.start_line else ""
                )
            sym = f" (`{loc.symbol}`)" if loc.symbol else ""
            lines.append(f"- `{loc.file_path}{span}`{sym}")
        lines.append("")
    notes = [ev for ev in reversed(f.events) if ev.event_type == "note"]
    if notes:
        lines.extend(["## Progress", ""])
        for ev in notes:
            who = f", {ev.author}" if ev.author else ""
            lines.extend([f"**{ev.created_at:%Y-%m-%d}{who}:** {ev.detail or ev.summary}", ""])
    if not any((f.problem, f.cause, f.plan, f.verification, f.scope_notes)) and f.notes_md.strip():
        lines.extend(["## Notes", "", f.notes_md.strip(), ""])
    return "\n".join(lines)
