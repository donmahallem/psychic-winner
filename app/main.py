"""FastAPI application for the scx Findings Tracker (v2: Leads + consecutive Findings + Tags)."""

from collections import defaultdict
from contextlib import asynccontextmanager
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
import json
import os
from pathlib import Path
import re
from urllib.parse import quote

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse, RedirectResponse
from sqlalchemy import case, func, literal, or_, select
from sqlalchemy.orm import Session, defer, selectinload

from .db import engine, get_db, wait_for_db
from .freshness import file_freshness, file_id, freshness, warm
from .importer import export_finding_md, import_markdown_dir
from .kept import kept
from .links import PR_URL, drop_link, has_landed, main_link, set_link
from .migrate import migrate_from_sqlite
from .models import (
    BenchRun,
    Finding,
    FindingCrate,
    FindingEvent,
    FindingFile,
    FindingPr,
    FindingRelation,
    FindingTag,
    Lead,
    LeadFile,
    PullRequest,
    PullRequestFile,
    TestBaseline,
)
from .repo import watch
from .reports import read_crap_reports, read_jscpd_reports, read_rca_reports
from .schema import LATEST, upgrade
from .schemas import (
    BenchIngestRequest,
    BenchRunOut,
    BundleRequest,
    ChildSummary,
    DismissRequest,
    EventOut,
    ExpectSlowRequest,
    FileLocationIn,
    FileLocationOut,
    FindingCreate,
    FindingDetail,
    FindingFileOut,
    FindingSummary,
    FindingUpdate,
    HeatBreakdown,
    IngestLeadsRequest,
    LeadCreate,
    LeadOut,
    ObserveSlowTestIn,
    OverlapHit,
    PromoteLeadRequest,
    PrOut,
    RankGiven,
    RankUpdate,
    RelationIn,
    RelationOut,
    TestBaselineIn,
    TestBaselineOut,
)

FINDINGS_MD_DIR = Path(os.environ.get("FINDINGS_MD_DIR", "/findings_md"))
LEGACY_SQLITE_PATH = Path(os.environ.get("LEGACY_SQLITE_PATH", "/legacy_sqlite/findings.db"))
REPORTS_DIR = Path(os.environ.get("REPORTS_DIR", "/reports"))
REPO_DIR = Path(os.environ.get("REPO_DIR", "/repo"))
# The commit of the tracker itself that the image was built from. Only the image sets it.
REVISION = os.environ.get("TRACKER_REVISION", "")
# The Angular app, built from `frontend/`
APP_DIR = Path(__file__).resolve().parent.parent / "static" / "app"
# The build puts a hash into these names, so a browser may keep them for good, all but the start
# file (see `web_app`). The hash has two shapes:
# esbuild names `main` and `styles` with capitals and digits (`main-27UITTPF.js`), and rolldown,
# which `@angular/build` then runs over the lazy chunks, uses the letters of base64
# (`chunk-B8mPt1-U.js`). A capital or a digit is asked for, so that a plain word of eight letters
# is no hash (`app-settings.js`): a hash without one is rare, and that file is just asked for again.
HASHED_NAME = re.compile(r"-(?=[a-z_-]*[A-Z0-9])[A-Za-z0-9_-]{8}\.(js|css)$")


def read_repo_head(repo_dir: Path, fresh: bool = False) -> str:
    """The short commit id of `repo_dir`. What only shows it takes the one that was read a few
    seconds ago; what records it asks with `fresh` (see `repo.py`)."""
    return watch.head(repo_dir, fresh)


def _warm_file_ids(repo_dir: Path, head: str) -> None:
    """After a new commit: read the files that findings are compared with, before a list asks."""
    with Session(engine) as db:
        paths = db.scalars(select(FindingFile.file_path).where(FindingFile.verified_hash != "").distinct()).all()
    warm(repo_dir, head, paths)


watch.on_change = _warm_file_ids

ACTIVE_STATUSES = {"open", "in_review", "partial", "blocked"}
RESOLVED_STATUSES = {"done", "wontfix"}
SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
SEVERITY_IMPACT = {"critical": 5, "high": 4, "medium": 3, "low": 2, "info": 1}

def _startup() -> None:
    wait_for_db(engine)
    upgrade(engine)
    stop_broken_loads(engine)
    with Session(engine) as db:
        count = db.scalar(select(func.count(Finding.id))) or 0
        if count == 0:
            if LEGACY_SQLITE_PATH.is_file():
                migrate_from_sqlite(db, LEGACY_SQLITE_PATH)
            if FINDINGS_MD_DIR.is_dir():
                import_markdown_dir(db, FINDINGS_MD_DIR, overwrite=False)
    read_repo_head(REPO_DIR)
    prepare_code_search(engine)


@asynccontextmanager
async def _lifespan(_: FastAPI):
    _startup()
    yield


app = FastAPI(title="scx Findings Tracker", version="3.1.0", lifespan=_lifespan)


def _format_span(s: int | None, e: int | None) -> str:
    if s is None:
        return "whole file"
    if e is None or e == s:
        return f"L{s}"
    return f"L{s}-L{e}"


def _ranges_overlap(s1: int | None, e1: int | None, s2: int | None, e2: int | None) -> bool:
    if s1 is None or s2 is None:
        return False
    a2 = e1 if e1 is not None else s1
    b2 = e2 if e2 is not None else s2
    return s1 <= b2 and s2 <= a2


def _crate_from_path(path: str) -> str:
    parts = path.replace("\\", "/").split("/")
    if len(parts) >= 2 and parts[0] == "crates":
        return parts[1]
    if parts and parts[0] == "xtask":
        return "xtask"
    return ""


def _resolve_finding_id(db: Session, ref: str) -> int:
    """Resolve either an integer ID (`42` or `#42`) or a legacy ID (`bugs-0013`)."""
    cleaned = ref.strip().lstrip("#")
    if cleaned.isdigit():
        return int(cleaned)
    fid = db.scalar(select(Finding.id).where(Finding.legacy_id == cleaned))
    if fid is None:
        raise HTTPException(status_code=404, detail=f"Finding '{ref}' not found")
    return fid


@dataclass
class HeatContext:
    """What the ranking and the lists need to know about other findings and PRs."""

    blocked_by: dict[int, list[int]]
    waits_for: dict[int, list[int]]
    unblocks: dict[int, int]
    overlaps_in_review: set[int]
    clashes: dict[int, list[int]]


def _heat_context(db: Session) -> HeatContext:
    """Kept between requests until something is written (see `kept.py`)."""
    return kept(db, "heat", _work_out_heat_context)


def _work_out_heat_context(db: Session) -> HeatContext:
    stmt = (
        select(FindingRelation.from_id, FindingRelation.to_id, Finding.status)
        .join(Finding, Finding.id == FindingRelation.to_id)
        .where(FindingRelation.kind == "depends_on")
    )
    blocked_by: dict[int, list[int]] = defaultdict(list)
    unblocks: dict[int, int] = defaultdict(int)
    active_ids = set(
        db.scalars(select(Finding.id).where(Finding.status.in_(ACTIVE_STATUSES))).all()
    )
    for from_id, to_id, to_status in db.execute(stmt).all():
        if to_status not in RESOLVED_STATUSES:
            blocked_by[from_id].append(to_id)
        if from_id in active_ids:
            unblocks[to_id] += 1

    in_review_files = set(
        db.scalars(
            select(FindingFile.file_path)
            .join(Finding, Finding.id == FindingFile.finding_id)
            .where(Finding.status == "in_review")
        ).all()
    )
    overlaps_in_review: set[int] = set()
    if in_review_files:
        for fid, st in db.execute(
            select(FindingFile.finding_id, Finding.status)
            .join(Finding, Finding.id == FindingFile.finding_id)
            .where(FindingFile.file_path.in_(in_review_files))
        ).all():
            if st != "in_review":
                overlaps_in_review.add(fid)

    waits_for: dict[int, list[int]] = defaultdict(list)
    own: set[tuple[int, int]] = set()
    for link, pr in db.execute(
        select(FindingPr, PullRequest).join(PullRequest, PullRequest.number == FindingPr.pr_number)
    ).all():
        if link.role == "waits_for" and not has_landed(pr):
            waits_for[link.finding_id].append(pr.number)
        if link.role == "fixes":
            own.add((link.finding_id, pr.number))

    clashes: dict[int, list[int]] = defaultdict(list)
    for fid, number in db.execute(
        select(FindingFile.finding_id, PullRequestFile.pr_number)
        .join(PullRequestFile, PullRequestFile.file_path == FindingFile.file_path)
        .join(PullRequest, PullRequest.number == PullRequestFile.pr_number)
        .where(PullRequest.state.in_(("OPEN", "DRAFT")))
        .distinct()
    ).all():
        if (fid, number) not in own:
            clashes[fid].append(number)

    return HeatContext(blocked_by, waits_for, unblocks, overlaps_in_review, clashes)


def _compute_heat(f: Finding, ctx: HeatContext) -> HeatBreakdown:
    blocked = bool(ctx.blocked_by.get(f.id) or ctx.waits_for.get(f.id) or f.status == "blocked")
    unblocks_count = ctx.unblocks.get(f.id, 0)
    in_review = f.id in ctx.overlaps_in_review
    clash = bool(ctx.clashes.get(f.id))
    impact = f.impact if f.impact is not None else SEVERITY_IMPACT.get(f.severity, 3)
    confidence = f.confidence if f.confidence is not None else 3
    effort = f.effort if f.effort is not None else 3
    conflict_risk = f.conflict_risk if f.conflict_risk is not None else 2
    maintainer_signal = f.maintainer_signal if f.maintainer_signal is not None else 0
    raw = (
        impact * 6.0
        + confidence * 4.0
        + (6 - effort) * 4.0
        + (6 - conflict_risk) * 3.0
        + maintainer_signal * 3.0
        + min(unblocks_count * 4.0, 12.0)
        - (25.0 if blocked else 0.0)
        - (5.0 if in_review or clash else 0.0)
    )
    score = round(max(0.0, min(100.0, raw)), 1)
    return HeatBreakdown(
        score=score,
        impact=impact,
        confidence=confidence,
        effort=effort,
        conflict_risk=conflict_risk,
        maintainer_signal=maintainer_signal,
        unblocks_count=unblocks_count,
        blocked=blocked,
        overlaps_in_review=in_review,
        clashes_with_open_pr=clash,
    )


def _child_counts(db: Session) -> dict[int, int]:
    rows = db.execute(
        select(Finding.parent_id, func.count(Finding.id))
        .where(Finding.parent_id.is_not(None))
        .group_by(Finding.parent_id)
    ).all()
    return {pid: cnt for pid, cnt in rows if pid is not None}


def _validate_parent(db: Session, child_id: int, parent_id: int | None) -> None:
    if parent_id is None:
        return
    if parent_id == child_id:
        raise HTTPException(status_code=400, detail="A finding cannot be its own parent")
    if not db.get(Finding, parent_id):
        raise HTTPException(status_code=404, detail=f"Parent finding #{parent_id} not found")
    cur: int | None = parent_id
    seen = {child_id}
    while cur is not None:
        if cur in seen:
            raise HTTPException(status_code=400, detail="Cycle detected in PR bundle hierarchy")
        seen.add(cur)
        cur = db.scalar(select(Finding.parent_id).where(Finding.id == cur))


def _to_lead_out(lead: Lead) -> LeadOut:
    return LeadOut(
        id=lead.id,
        fingerprint=lead.fingerprint,
        source=lead.source,
        status=lead.status,
        title=lead.title,
        summary=lead.summary,
        suggested_tags=[t for t in lead.suggested_tags.split(",") if t],
        severity=lead.severity,
        baseline_commit=lead.baseline_commit or "",
        metrics_json=lead.metrics_json,
        status_reason=lead.status_reason,
        promoted_finding_id=lead.promoted_finding_id,
        files=[
            FileLocationOut(
                id=fl.id,
                file_path=fl.file_path,
                crate_name=fl.crate_name,
                start_line=fl.start_line,
                end_line=fl.end_line,
                symbol=fl.symbol,
                note="",
            )
            for fl in lead.files
        ],
        created_at=lead.created_at,
        updated_at=lead.updated_at,
    )


def _pr_out(link: FindingPr) -> PrOut:
    pr = link.pull
    return PrOut(
        number=pr.number,
        role=link.role,
        note=link.note,
        title=pr.title,
        state=pr.state,
        ci=pr.ci,
        unresolved=pr.unresolved,
        landed_commit=pr.landed_commit,
        landed=has_landed(pr),
        url=PR_URL.format(pr.number),
    )


def _to_summary(f: Finding, ctx: HeatContext, child_count: int = 0, head: str = "") -> FindingSummary:
    heat = _compute_heat(f, ctx)
    main = main_link(f)
    fresh, changed = freshness(f, REPO_DIR, head)
    claimed = claim_is_live(f)
    return FindingSummary(
        id=f.id,
        legacy_id=f.legacy_id,
        title=f.title,
        status=f.status,
        severity=f.severity,
        tags=sorted(t.tag for t in f.tags),
        advice=f.advice,
        baseline_commit=f.baseline_commit,
        last_verified_commit=f.last_verified_commit or "",
        source=f.source,
        upstream_crate=f.upstream_crate,
        pr_number=main.pr_number if main else None,
        pr_url=PR_URL.format(main.pr_number) if main else "",
        pr_state=main.pull.state if main else "",
        pr_ci=main.pull.ci if main else "",
        pr_note=(main.pull.maintainer_note if main else "")[:255],
        prs=[_pr_out(ln) for ln in f.pr_links],
        issue_number=f.issue_number,
        status_reason=f.status_reason,
        remaining=f.remaining,
        landed_commit=f.landed_commit,
        claimed_by=f.claimed_by if claimed else "",
        claimed_at=f.claimed_at if claimed else None,
        revision=f.revision,
        freshness=fresh,
        changed_files=changed,
        crates=sorted(c.crate_name for c in f.crates),
        file_count=len(f.files),
        parent_id=f.parent_id,
        child_count=child_count,
        blocked_by=sorted(ctx.blocked_by.get(f.id, [])),
        waits_for_prs=sorted(ctx.waits_for.get(f.id, [])),
        clashing_prs=sorted(ctx.clashes.get(f.id, [])),
        heat_score=heat.score,
        heat=heat,
        updated_at=f.updated_at,
    )


# The ways into the app from the addresses of the pages before it, for bookmarks and older notes.
# They are 307 and not 308: a browser keeps a 308 for good, and would still go to `/app/` when an
# older image, which has no app, runs at this address again. A 307 is not kept.


@app.get("/", include_in_schema=False)
@app.get("/old", include_in_schema=False)
@app.get("/new", include_in_schema=False)
def home():
    """The browser carries a `#13` over by itself, and the app opens that finding."""
    return RedirectResponse("/app/", status_code=307)


@app.get("/finding/{finding_ref}", include_in_schema=False)
def finding_page(finding_ref: str):
    return RedirectResponse(f"/app/findings/{quote(finding_ref, safe='')}", status_code=307)


def _browser_has(request: Request, etag: str, last_modified: str) -> bool:
    """Whether the browser says that it has this very file. The time counts only without an ETag."""
    tags = request.headers.get("if-none-match")
    if tags is not None:
        return tags.strip() == "*" or etag in [t.strip().removeprefix("W/") for t in tags.split(",")]
    try:
        since = parsedate_to_datetime(request.headers.get("if-modified-since", ""))
        return since >= parsedate_to_datetime(last_modified)
    except (TypeError, ValueError):  # no date, or none that can be read or compared
        return False


def _app_file(request: Request, file: Path, keep: str) -> Response:
    """The file, or 304 without it if the browser has it already: `FileResponse` sends the ETag but
    does not look at the one that comes back."""
    # With `stat_result` the headers are there at once, and not only when the file is sent
    whole = FileResponse(file, headers={"Cache-Control": keep}, stat_result=file.stat())
    if not _browser_has(request, whole.headers["etag"], whole.headers["last-modified"]):
        return whole
    same = {name: whole.headers[name] for name in ("etag", "last-modified", "cache-control")}
    return Response(status_code=304, headers=same)


@app.get("/app", include_in_schema=False)
@app.get("/app/{path:path}", include_in_schema=False)
def web_app(request: Request, path: str = ""):
    """The Angular app: its files, and its start page for every address inside it (the app
    reads the address itself, so `/app/findings/13` has to answer too)."""
    if path:
        target = (APP_DIR / path).resolve()
        if target.is_relative_to(APP_DIR.resolve()) and target.is_file():
            # `main-….js` gets its name from esbuild before rolldown rewrites what is in it, so another
            # rolldown can put other chunk names into it under the same name. A browser that kept the
            # old one would ask for chunks that are gone, so it asks for this file each time.
            hashed = HASHED_NAME.search(target.name) and not target.name.startswith("main-")
            keep = "public, max-age=31536000, immutable" if hashed else "no-cache"
            return _app_file(request, target, keep)
        if "." in path.rsplit("/", 1)[-1]:
            raise HTTPException(status_code=404, detail=f"No file '{path}' in the web app")
    index = APP_DIR / "index.html"
    if not index.is_file():
        raise HTTPException(
            status_code=404,
            detail="The web app is not built yet: docker compose -f docker-compose.dev.yml run --rm web npm run build",
        )
    return _app_file(request, index, "no-cache")


@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    """That the tracker answers, and what it runs on. `repo_head` is the commit of the scx clone it
    looks at; `revision` is the commit of the tracker's own code that the image was built from, and
    null outside such an image."""
    findings = db.scalar(select(func.count(Finding.id))) or 0
    leads = db.scalar(select(func.count(Lead.id))) or 0
    return {
        "status": "ok",
        "findings": findings,
        "leads": leads,
        "dialect": engine.dialect.name,
        "repo_head": read_repo_head(REPO_DIR),
        "schema_version": LATEST,
        "revision": REVISION or None,
    }


# ─────────────────────────── FINDINGS ───────────────────────────


# The write-up of a finding is long (the old markdown alone is several thousand characters) and a
# list shows none of it. Leaving these columns out makes a list of all findings three times faster.
WITHOUT_WRITE_UP = tuple(
    defer(c)
    for c in (
        Finding.problem,
        Finding.cause,
        Finding.plan,
        Finding.verification,
        Finding.scope_notes,
        Finding.extra_md,
        Finding.notes_md,
    )
)


def _csv(value: str | None) -> list[str]:
    """`a,b` as a list: how a filter takes several values."""
    return [v.strip() for v in (value or "").split(",") if v.strip()]


# What a list of findings can be ordered by: the key, and the direction it has unless one is asked for
FINDING_SORTS = {
    "heat": (lambda x: (x.heat_score, -SEVERITY_ORDER.get(x.severity, 9), -x.id), "desc"),
    "updated": (lambda x: x.updated_at, "desc"),
    "id": (lambda x: x.id, "asc"),
    "severity": (lambda x: (-SEVERITY_ORDER.get(x.severity, 9), x.heat_score), "desc"),
    "status": (lambda x: (x.status, -x.heat_score), "asc"),
    "title": (lambda x: x.title.lower(), "asc"),
    "files": (lambda x: x.file_count, "desc"),
}


def find_findings(
    db: Session,
    *,
    tag: str | None = None,
    status: str | None = None,
    severity: str | None = None,
    crate: str | None = None,
    file: str | None = None,
    source: str | None = None,
    unblocked: bool = False,
    active_only: bool = False,
    stale_only: bool = False,
    has_pr: bool | None = None,
    not_claimed_by_others: bool = False,
    me: str = "",
    q: str | None = None,
    sort: str = "heat",
    dir: str | None = None,
) -> list[FindingSummary]:
    """Every finding that passes the filters, in order. The heat and the freshness are worked
    out here and not in the database, so a page is cut from this list afterwards."""
    stmt = select(Finding).options(
        *WITHOUT_WRITE_UP,
        selectinload(Finding.tags),
        selectinload(Finding.crates),
        selectinload(Finding.files),
        selectinload(Finding.pr_links).selectinload(FindingPr.pull),
    )
    if tags := _csv(tag):
        stmt = stmt.where(Finding.tags.any(FindingTag.tag.in_(tags)))
    if statuses := _csv(status):
        stmt = stmt.where(Finding.status.in_(statuses))
    elif unblocked:
        stmt = stmt.where(Finding.status.in_({"open", "partial"}))
    elif active_only:
        stmt = stmt.where(Finding.status.in_(ACTIVE_STATUSES))
    if severities := _csv(severity):
        stmt = stmt.where(Finding.severity.in_(severities))
    if source:
        stmt = stmt.where(Finding.source.ilike(f"%{source}%"))
    if has_pr is True:
        stmt = stmt.where(Finding.pr_links.any())
    elif has_pr is False:
        stmt = stmt.where(~Finding.pr_links.any())
    if crates := _csv(crate):
        stmt = stmt.where(Finding.crates.any(FindingCrate.crate_name.in_(crates)))
    if file:
        stmt = stmt.where(Finding.files.any(FindingFile.file_path.ilike(f"%{file}%")))
    if q:
        like = f"%{q}%"
        conds = [
            Finding.legacy_id.ilike(like),
            Finding.title.ilike(like),
            Finding.advice.ilike(like),
            Finding.problem.ilike(like),
            Finding.cause.ilike(like),
            Finding.plan.ilike(like),
            Finding.verification.ilike(like),
            Finding.scope_notes.ilike(like),
            Finding.extra_md.ilike(like),
            Finding.notes_md.ilike(like),
            Finding.remaining.ilike(like),
            Finding.events.any(FindingEvent.detail.ilike(like)),
            Finding.tags.any(FindingTag.tag.ilike(like)),
            Finding.files.any(FindingFile.file_path.ilike(like)),
            Finding.crates.any(FindingCrate.crate_name.ilike(like)),
        ]
        number = q.lstrip("#Ff")
        if number.isdigit():
            conds.append(Finding.id == int(number))
            conds.append(Finding.pr_links.any(FindingPr.pr_number == int(number)))
        stmt = stmt.where(or_(*conds))

    rows = db.scalars(stmt.order_by(Finding.updated_at.desc())).all()
    ctx = _heat_context(db)
    cmap = _child_counts(db)
    # Who asks what changed wants to know it of the commit that is there now
    head = read_repo_head(REPO_DIR, fresh=stale_only)
    out = []
    for f in rows:
        if unblocked and (ctx.blocked_by.get(f.id) or ctx.waits_for.get(f.id)):
            continue
        if not_claimed_by_others and claim_is_live(f) and f.claimed_by != me:
            continue
        row = _to_summary(f, ctx, child_count=cmap.get(f.id, 0), head=head)
        if stale_only and row.freshness != "changed":
            continue
        out.append(row)
    key, usual = FINDING_SORTS[sort]
    out.sort(key=key, reverse=(dir or usual) == "desc")
    return out


@app.get("/api/findings", response_model=list[FindingSummary])
def list_findings(
    response: Response,
    tag: str | None = None,
    status: str | None = None,
    severity: str | None = None,
    crate: str | None = None,
    file: str | None = None,
    source: str | None = None,
    unblocked: bool = False,
    active_only: bool = False,
    stale_only: bool = False,
    has_pr: bool | None = None,
    not_claimed_by_others: bool = False,
    me: str = "",
    q: str | None = None,
    sort: str = Query(default="heat", pattern="^(heat|updated|id|severity|status|title|files)$"),
    dir: str | None = Query(default=None, pattern="^(asc|desc)$"),
    limit: int = Query(default=200, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """One page of findings. `tag`, `status`, `severity` and `crate` take one value or several
    with commas. The header `X-Total-Count` says how many pass the filters in all."""
    rows = find_findings(
        db,
        tag=tag,
        status=status,
        severity=severity,
        crate=crate,
        file=file,
        source=source,
        unblocked=unblocked,
        active_only=active_only,
        stale_only=stale_only,
        has_pr=has_pr,
        not_claimed_by_others=not_claimed_by_others,
        me=me,
        q=q,
        sort=sort,
        dir=dir,
    )
    response.headers["X-Total-Count"] = str(len(rows))
    return rows[offset : offset + limit]


@app.get("/api/ranked", response_model=list[FindingSummary])
def ranked_findings(
    tag: str | None = None,
    crate: str | None = None,
    unblocked: bool = True,
    me: str = "",
    limit: int = Query(default=30, ge=1, le=200),
    db: Session = Depends(get_db),
):
    return find_findings(
        db,
        tag=tag,
        crate=crate,
        unblocked=unblocked,
        active_only=not unblocked,
        not_claimed_by_others=unblocked,
        me=me,
    )[:limit]


@app.get("/api/findings/{finding_ref}", response_model=FindingDetail)
def get_finding(finding_ref: str, db: Session = Depends(get_db)):
    """Everything about one finding.

    `freshness` of a file: `changed` since the finding was last checked against the code, `fresh`
    if it is still the same, `unknown` if there was nothing to compare it with. `rank_given`: true
    for each value of the heat that somebody gave, false for one that the tracker derives."""
    fid = _resolve_finding_id(db, finding_ref)
    stmt = (
        select(Finding)
        .where(Finding.id == fid)
        .options(
            selectinload(Finding.tags),
            selectinload(Finding.crates),
            selectinload(Finding.files),
            selectinload(Finding.outgoing_relations).selectinload(FindingRelation.to_finding),
            selectinload(Finding.incoming_relations).selectinload(FindingRelation.from_finding),
            selectinload(Finding.events),
            selectinload(Finding.pr_links).selectinload(FindingPr.pull),
            selectinload(Finding.children).selectinload(Finding.tags),
            selectinload(Finding.source_leads).selectinload(Lead.files),
        )
    )
    f = db.scalar(stmt)
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")

    ctx = _heat_context(db)
    head = read_repo_head(REPO_DIR)

    rels: list[RelationOut] = []
    for r in f.outgoing_relations:
        rels.append(
            RelationOut(
                id=r.id,
                from_id=r.from_id,
                to_id=r.to_id,
                kind=r.kind,
                reason=r.reason,
                other_id=r.to_id,
                other_title=r.to_finding.title,
                other_status=r.to_finding.status,
                direction="outgoing",
            )
        )
    for r in f.incoming_relations:
        rels.append(
            RelationOut(
                id=r.id,
                from_id=r.from_id,
                to_id=r.to_id,
                kind=r.kind,
                reason=r.reason,
                other_id=r.from_id,
                other_title=r.from_finding.title,
                other_status=r.from_finding.status,
                direction="incoming",
            )
        )

    overlaps: list[OverlapHit] = []
    my_paths = {loc.file_path for loc in f.files}
    if my_paths:
        other_locs = db.scalars(
            select(FindingFile)
            .where(FindingFile.file_path.in_(my_paths), FindingFile.finding_id != f.id)
            .options(selectinload(FindingFile.finding))
        ).all()
        my_by_path: dict[str, list[FindingFile]] = defaultdict(list)
        for loc in f.files:
            my_by_path[loc.file_path].append(loc)
        seen_pairs: set[tuple[int, str, bool]] = set()
        for ol in other_locs:
            for ml in my_by_path[ol.file_path]:
                lo = _ranges_overlap(ml.start_line, ml.end_line, ol.start_line, ol.end_line)
                key = (ol.finding_id, ol.file_path, lo)
                if key in seen_pairs:
                    continue
                seen_pairs.add(key)
                overlaps.append(
                    OverlapHit(
                        other_id=ol.finding_id,
                        other_title=ol.finding.title,
                        other_status=ol.finding.status,
                        file_path=ol.file_path,
                        line_overlap=lo,
                        my_lines=_format_span(ml.start_line, ml.end_line),
                        other_lines=_format_span(ol.start_line, ol.end_line),
                    )
                )

    states = {loc.id: file_freshness(loc, REPO_DIR, head) for loc in f.files}
    return FindingDetail(
        **_to_summary(f, ctx, child_count=len(f.children), head=head).model_dump(),
        problem=f.problem,
        cause=f.cause,
        plan=f.plan,
        verification=f.verification,
        scope_notes=f.scope_notes,
        extra_md=f.extra_md,
        notes_md=f.notes_md,
        source_md_file=f.source_md_file,
        created_at=f.created_at,
        children=[
            ChildSummary(
                id=ch.id,
                legacy_id=ch.legacy_id,
                title=ch.title,
                status=ch.status,
                severity=ch.severity,
                tags=sorted(t.tag for t in ch.tags),
                heat_score=_compute_heat(ch, ctx).score,
                pr_number=ch.pr_number,
            )
            for ch in sorted(f.children, key=lambda c: c.id)
        ],
        source_leads=[_to_lead_out(ld) for ld in f.source_leads],
        files=[
            FindingFileOut(
                id=loc.id,
                file_path=loc.file_path,
                crate_name=loc.crate_name,
                start_line=loc.start_line,
                end_line=loc.end_line,
                symbol=loc.symbol,
                note=loc.note,
                changed=states[loc.id] == "changed",
                freshness=states[loc.id],  # type: ignore[arg-type]
            )
            for loc in f.files
        ],
        relations=rels,
        overlaps=overlaps,
        events=[
            EventOut(
                id=ev.id,
                event_type=ev.event_type,
                summary=ev.summary,
                author=ev.author,
                detail=ev.detail,
                created_at=ev.created_at,
            )
            # Notes are part of the write-up, so all of them; of the log, the last ones.
            for i, ev in enumerate(f.events)
            if i < 30 or ev.event_type == "note"
        ],
        # Nothing is stored for a value that nobody gave (see `_compute_heat`)
        rank_given=RankGiven(
            impact=f.impact is not None,
            confidence=f.confidence is not None,
            effort=f.effort is not None,
            conflict_risk=f.conflict_risk is not None,
            maintainer_signal=f.maintainer_signal is not None,
        ),
    )


def _check_status(status: str, reason: str, landed_commit: str) -> None:
    """A finding is not closed or parked without saying why, or nobody can tell it was right."""
    if status == "done" and not (landed_commit or reason.strip()):
        raise HTTPException(
            400, "`done` needs the commit on main (`landed_commit`, or `cli.py land`) or a `status_reason`"
        )
    if status in ("wontfix", "blocked") and not reason.strip():
        raise HTTPException(400, f"`{status}` needs a `status_reason`")


@app.post("/api/findings", response_model=FindingDetail, status_code=201)
def create_finding(payload: FindingCreate, db: Session = Depends(get_db)):
    if payload.legacy_id:
        if db.scalar(select(Finding.id).where(Finding.legacy_id == payload.legacy_id)):
            raise HTTPException(status_code=409, detail=f"Legacy ID '{payload.legacy_id}' exists")
    if payload.parent_id is not None and not db.get(Finding, payload.parent_id):
        raise HTTPException(status_code=404, detail=f"Parent finding #{payload.parent_id} not found")

    _check_status(payload.status, payload.status_reason, payload.landed_commit)

    f = Finding(
        legacy_id=payload.legacy_id,
        title=payload.title.strip()[:255],
        status=payload.status,
        severity=payload.severity,
        advice=payload.advice[:255],
        baseline_commit=(payload.baseline_commit or read_repo_head(REPO_DIR, fresh=True))[:64],
        last_verified_commit=(payload.last_verified_commit or payload.baseline_commit or read_repo_head(REPO_DIR, fresh=True))[:64],
        source=payload.source[:128],
        upstream_crate=payload.upstream_crate[:64],
        issue_number=payload.issue_number,
        status_reason=payload.status_reason,
        remaining=payload.remaining,
        landed_commit=payload.landed_commit[:64],
        problem=payload.problem,
        cause=payload.cause,
        plan=payload.plan,
        verification=payload.verification,
        scope_notes=payload.scope_notes,
        extra_md=payload.extra_md,
        notes_md=payload.notes_md,
        impact=payload.impact,
        confidence=payload.confidence,
        effort=payload.effort,
        conflict_risk=payload.conflict_risk,
        maintainer_signal=payload.maintainer_signal,
        parent_id=payload.parent_id,
    )
    db.add(f)
    db.flush()

    for t in sorted({t.strip().lower() for t in payload.tags if t.strip()}):
        f.tags.append(FindingTag(tag=t[:48]))

    crates = set(payload.crates)
    for loc in payload.files:
        cname = loc.crate_name or _crate_from_path(loc.file_path)
        if cname:
            crates.add(cname)
        f.files.append(
            FindingFile(
                file_path=loc.file_path[:255],
                crate_name=cname[:64],
                start_line=loc.start_line,
                end_line=loc.end_line,
                symbol=loc.symbol[:128],
                note=loc.note[:255],
            )
        )
    for c in sorted(crates):
        if c:
            f.crates.append(FindingCrate(crate_name=c[:64]))

    prs = dict(payload.prs)
    if payload.pr_number:
        prs.setdefault(payload.pr_number, "fixes")
    for number, role in prs.items():
        set_link(db, f, number, role)
    # A new finding describes the code as it is now, unless it names another commit.
    head = read_repo_head(REPO_DIR, fresh=True)
    if head and f.last_verified_commit[:10] == head:
        for loc in f.files:
            loc.verified_hash = file_id(REPO_DIR, head, loc.file_path)

    f.events.append(FindingEvent(event_type="created", summary=f"Created ({f.status}, {f.severity})"))
    db.commit()
    return get_finding(str(f.id), db)


@app.patch("/api/findings/{finding_ref}", response_model=FindingDetail)
def update_finding(finding_ref: str, payload: FindingUpdate, db: Session = Depends(get_db)):
    fid = _resolve_finding_id(db, finding_ref)
    f = db.scalar(
        select(Finding)
        .where(Finding.id == fid)
        .options(selectinload(Finding.crates), selectinload(Finding.tags))
    )
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")

    data = payload.model_dump(exclude_unset=True)
    expected = data.pop("expected_revision", None)
    if expected is not None and expected != f.revision:
        raise HTTPException(
            409, f"#{fid} was changed in the meantime (revision {f.revision}, yours was {expected}). Load it again."
        )
    if "parent_id" in data:
        _validate_parent(db, fid, data["parent_id"])
    if data.get("status") and data["status"] != f.status:
        _check_status(
            data["status"],
            data.get("status_reason", f.status_reason) or "",
            data.get("landed_commit", f.landed_commit) or "",
        )
    crates = data.pop("crates", None)
    tags = data.pop("tags", None)
    changes: list[str] = []
    if "pr_number" in data:
        number = data.pop("pr_number")
        if number is None and f.pr_number:
            changes.append(f"PR #{f.pr_number} removed")
            drop_link(f, f.pr_number)
        elif number and set_link(db, f, number, "fixes"):
            changes.append(f"PR #{number}: fixes")
    nullable = {"issue_number", "parent_id", "impact", "confidence", "effort", "conflict_risk", "maintainer_signal"}
    for k, v in data.items():
        old = getattr(f, k)
        if v is None and k not in nullable:
            continue
        if old != v:
            setattr(f, k, v)
            changes.append(f"{k}: {old} -> {v}" if k in ("status", "severity", "issue_number") else k)
    if f.status in RESOLVED_STATUSES:
        f.claimed_by, f.claimed_at = "", None
    if tags is not None and {t.strip().lower() for t in tags if t.strip()} != {t.tag for t in f.tags}:
        changes.append("tags")
    if crates is not None and {c.strip() for c in crates if c.strip()} != {c.crate_name for c in f.crates}:
        changes.append("crates")
    if tags is not None:
        f.tags.clear()
        db.flush()
        for t in sorted({t.strip().lower() for t in tags if t.strip()}):
            f.tags.append(FindingTag(tag=t[:48]))
    if crates is not None:
        f.crates.clear()
        db.flush()
        for c in sorted({c.strip() for c in crates if c.strip()}):
            f.crates.append(FindingCrate(crate_name=c[:64]))
    if changes:
        f.revision += 1
        f.events.append(FindingEvent(event_type="updated", summary=", ".join(changes)[:255]))
    db.commit()
    return get_finding(str(fid), db)


@app.post("/api/findings/{finding_ref}/rank", response_model=FindingDetail)
def rank_finding(finding_ref: str, payload: RankUpdate, db: Session = Depends(get_db)):
    fid = _resolve_finding_id(db, finding_ref)
    f = db.get(Finding, fid)
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")
    changed = []
    for k in ("impact", "confidence", "effort", "conflict_risk", "maintainer_signal"):
        v = getattr(payload, k)
        if v is not None:
            setattr(f, k, v)
            changed.append(f"{k}={v}")
    if changed or payload.reason:
        summary = ", ".join(changed)
        if payload.reason:
            summary = f"{summary} ({payload.reason})" if summary else payload.reason
        f.events.append(FindingEvent(event_type="ranked", summary=summary[:255]))
    db.commit()
    return get_finding(str(fid), db)


@app.delete("/api/findings/{finding_ref}", status_code=204)
def delete_finding(finding_ref: str, db: Session = Depends(get_db)):
    fid = _resolve_finding_id(db, finding_ref)
    f = db.get(Finding, fid)
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")
    db.delete(f)
    db.commit()


@app.post("/api/findings/{finding_ref}/files", response_model=FileLocationOut, status_code=201)
def add_file_location(finding_ref: str, loc: FileLocationIn, db: Session = Depends(get_db)):
    fid = _resolve_finding_id(db, finding_ref)
    f = db.scalar(select(Finding).where(Finding.id == fid).options(selectinload(Finding.crates)))
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")
    cname = loc.crate_name or _crate_from_path(loc.file_path)
    row = FindingFile(
        finding_id=fid,
        file_path=loc.file_path.strip()[:255],
        crate_name=cname[:64],
        start_line=loc.start_line,
        end_line=loc.end_line,
        symbol=loc.symbol[:128],
        note=loc.note[:255],
        verified_hash=file_id(REPO_DIR, read_repo_head(REPO_DIR, fresh=True), loc.file_path.strip()),
    )
    f.revision += 1
    db.add(row)
    if cname and not any(c.crate_name == cname for c in f.crates):
        f.crates.append(FindingCrate(crate_name=cname[:64]))
    db.commit()
    db.refresh(row)
    return FileLocationOut(
        id=row.id,
        file_path=row.file_path,
        crate_name=row.crate_name,
        start_line=row.start_line,
        end_line=row.end_line,
        symbol=row.symbol,
        note=row.note,
    )


@app.delete("/api/findings/{finding_ref}/files/{file_id}", status_code=204)
def delete_file_location(finding_ref: str, file_id: int, db: Session = Depends(get_db)):
    fid = _resolve_finding_id(db, finding_ref)
    row = db.get(FindingFile, file_id)
    if not row or row.finding_id != fid:
        raise HTTPException(status_code=404, detail="File location not found")
    db.delete(row)
    db.commit()


# ─────────────────────────── LEADS ───────────────────────────


LEAD_SORTS = {"id": Lead.id, "updated": Lead.updated_at, "source": Lead.source, "title": Lead.title}


@app.get("/api/leads", response_model=list[LeadOut])
def list_leads(
    response: Response,
    status: str | None = Query(default="new"),
    source: str | None = None,
    source_is: str | None = None,
    tag: str | None = None,
    q: str | None = None,
    sort: str = Query(default="id", pattern="^(id|updated|source|title)$"),
    dir: str = Query(default="desc", pattern="^(asc|desc)$"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """One page of leads, the newest first. `status` takes one value, several with commas, or
    `all`. `source` finds a part of the source, `source_is` only the whole of it, as
    `/api/leads/facets` names it. If `q` is the number of a lead (`L-5`, `l-5` or `5`), that lead
    comes first, whatever the order, and those whose text has the number in it follow; it has to
    pass the other filters too. The header `X-Total-Count` says how many pass the filters in all."""
    conds = []
    first = []
    statuses = _csv(status)
    if statuses and "all" not in statuses:
        conds.append(Lead.status.in_(statuses))
    if source:
        conds.append(Lead.source.ilike(f"%{source}%"))
    if source_is:
        conds.append(Lead.source == source_is)
    if tag:
        # `suggested_tags` is "bug,perf": look for the whole tag between commas
        conds.append((literal(",") + Lead.suggested_tags + literal(",")).like(f"%,{tag.strip().lower()},%"))
    if q:
        like = f"%{q}%"
        any_of = [Lead.title.ilike(like), Lead.summary.ilike(like), Lead.files.any(LeadFile.file_path.ilike(like))]
        number = q.upper().removeprefix("L-").removeprefix("L")
        if number.isdigit():
            any_of.append(Lead.id == int(number))
            first.append(case((Lead.id == int(number), 0), else_=1))
        conds.append(or_(*any_of))
    response.headers["X-Total-Count"] = str(db.scalar(select(func.count(Lead.id)).where(*conds)) or 0)
    order = LEAD_SORTS[sort].asc() if dir == "asc" else LEAD_SORTS[sort].desc()
    stmt = select(Lead).options(selectinload(Lead.files)).where(*conds)
    rows = db.scalars(stmt.order_by(*first, order, Lead.id.desc()).limit(limit).offset(offset)).all()
    return [_to_lead_out(r) for r in rows]


@app.get("/api/leads/facets")
def lead_facets(db: Session = Depends(get_db)):
    """How many leads there are of each status, source and tag: what the filters of a list offer.
    All three count every lead, of any status. A lead with several tags counts for each of them,
    and one without a tag for none, so `by_tag` does not add up to `total`."""
    by_status = dict(db.execute(select(Lead.status, func.count(Lead.id)).group_by(Lead.status)).all())
    by_source = dict(db.execute(select(Lead.source, func.count(Lead.id)).group_by(Lead.source)).all())
    # `suggested_tags` is "bug,perf". Few combinations exist, so the database counts those.
    by_tag: dict[str, int] = defaultdict(int)
    for tags, n in db.execute(select(Lead.suggested_tags, func.count(Lead.id)).group_by(Lead.suggested_tags)):
        for t in {t for t in tags.split(",") if t}:
            by_tag[t] += n
    return {
        "by_status": by_status,
        "by_source": by_source,
        "total": sum(by_status.values()),
        "by_tag": dict(sorted(by_tag.items())),
    }


@app.post("/api/leads", response_model=LeadOut, status_code=201)
def create_lead(payload: LeadCreate, db: Session = Depends(get_db)):
    if payload.fingerprint:
        existing = db.scalar(
            select(Lead).where(Lead.fingerprint == payload.fingerprint).options(selectinload(Lead.files))
        )
        if existing:
            return _to_lead_out(existing)
    lead = Lead(
        fingerprint=payload.fingerprint[:191] if payload.fingerprint else None,
        source=payload.source[:128],
        status="new",
        title=payload.title.strip()[:255],
        summary=payload.summary,
        suggested_tags=",".join(sorted({t.strip().lower() for t in payload.suggested_tags if t.strip()})),
        severity=payload.severity,
        baseline_commit=(payload.baseline_commit or read_repo_head(REPO_DIR, fresh=True))[:64],
        metrics_json=payload.metrics_json,
    )
    db.add(lead)
    db.flush()
    for loc in payload.files:
        lead.files.append(
            LeadFile(
                file_path=loc.file_path[:255],
                crate_name=(loc.crate_name or _crate_from_path(loc.file_path))[:64],
                start_line=loc.start_line,
                end_line=loc.end_line,
                symbol=loc.symbol[:128],
            )
        )
    db.commit()
    db.refresh(lead)
    return _to_lead_out(lead)


@app.post("/api/leads/{lead_id}/promote", response_model=FindingDetail)
def promote_lead(lead_id: int, payload: PromoteLeadRequest | None = None, db: Session = Depends(get_db)):
    lead = db.scalar(select(Lead).where(Lead.id == lead_id).options(selectinload(Lead.files)))
    if not lead:
        raise HTTPException(status_code=404, detail=f"Lead L-{lead_id} not found")
    if lead.promoted_finding_id:
        return get_finding(str(lead.promoted_finding_id), db)

    p = payload or PromoteLeadRequest()
    tags = p.tags if p.tags is not None else [t for t in lead.suggested_tags.split(",") if t]
    created = create_finding(
        FindingCreate(
            title=p.title or lead.title,
            severity=p.severity or lead.severity,  # type: ignore[arg-type]
            tags=tags or ["bug"],
            source=lead.source,
            baseline_commit=lead.baseline_commit or read_repo_head(REPO_DIR, fresh=True),
            last_verified_commit=read_repo_head(REPO_DIR, fresh=True) or lead.baseline_commit,
            parent_id=p.parent_id,
            problem=p.problem or lead.summary,
            cause=p.cause,
            plan=p.plan,
            verification=p.verification,
            scope_notes=p.scope_notes,
            files=[
                FileLocationIn(
                    file_path=fl.file_path,
                    crate_name=fl.crate_name,
                    start_line=fl.start_line,
                    end_line=fl.end_line,
                    symbol=fl.symbol,
                )
                for fl in lead.files
            ],
        ),
        db,
    )
    lead.status = "promoted"
    lead.promoted_finding_id = created.id
    db.commit()
    return get_finding(str(created.id), db)


@app.post("/api/leads/{lead_id}/fold/{finding_ref}", response_model=FindingDetail)
def fold_lead_into_finding(lead_id: int, finding_ref: str, db: Session = Depends(get_db)):
    fid = _resolve_finding_id(db, finding_ref)
    lead = db.scalar(select(Lead).where(Lead.id == lead_id).options(selectinload(Lead.files)))
    if not lead:
        raise HTTPException(status_code=404, detail=f"Lead L-{lead_id} not found")
    f = db.scalar(
        select(Finding)
        .where(Finding.id == fid)
        .options(selectinload(Finding.crates), selectinload(Finding.files))
    )
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")

    existing_crates = {c.crate_name for c in f.crates}
    existing_locs = {(loc.file_path, loc.start_line, loc.end_line) for loc in f.files}
    for fl in lead.files:
        if fl.crate_name and fl.crate_name not in existing_crates:
            f.crates.append(FindingCrate(crate_name=fl.crate_name))
            existing_crates.add(fl.crate_name)
        key = (fl.file_path, fl.start_line, fl.end_line)
        if key not in existing_locs:
            f.files.append(
                FindingFile(
                    file_path=fl.file_path,
                    crate_name=fl.crate_name,
                    start_line=fl.start_line,
                    end_line=fl.end_line,
                    symbol=fl.symbol,
                    note=f"folded from L-{lead.id}",
                )
            )
            existing_locs.add(key)

    lead.status = "folded"
    lead.promoted_finding_id = fid
    f.events.append(FindingEvent(event_type="folded", summary=f"Folded lead L-{lead.id} ({lead.source})"))
    db.commit()
    return get_finding(str(fid), db)


@app.post("/api/leads/{lead_id}/dismiss", response_model=LeadOut)
def dismiss_lead(lead_id: int, payload: DismissRequest | None = None, db: Session = Depends(get_db)):
    lead = db.scalar(select(Lead).where(Lead.id == lead_id).options(selectinload(Lead.files)))
    if not lead:
        raise HTTPException(status_code=404, detail=f"Lead L-{lead_id} not found")
    lead.status = "dismissed"
    lead.status_reason = payload.reason.strip() if payload else ""
    db.commit()
    return _to_lead_out(lead)


@app.post("/api/leads/ingest")
def ingest_leads(payload: IngestLeadsRequest, db: Session = Depends(get_db)):
    """Ingest unconfirmed scanner signals from cargo-crap, rust-code-analysis, and jscpd into
    `leads` (never consuming Finding IDs!), skipping known fingerprints & (file, symbol) hits."""
    existing_fps = set(
        db.scalars(select(Lead.fingerprint).where(Lead.fingerprint.is_not(None))).all()
    )
    existing_syms = {
        (fp, sym)
        for fp, sym in db.execute(
            select(FindingFile.file_path, FindingFile.symbol).where(FindingFile.symbol != "")
        ).all()
    } | {
        (fp, sym)
        for fp, sym in db.execute(
            select(LeadFile.file_path, LeadFile.symbol)
            .join(Lead, Lead.id == LeadFile.lead_id)
            .where(LeadFile.symbol != "", Lead.status != "dismissed")
        ).all()
    }

    created_ids: list[int] = []
    skipped = 0
    # Hits that are new and strong enough, but over this run's limit for their tool
    left: dict[str, int] = defaultdict(int)
    made: dict[str, int] = defaultdict(int)
    commit_sha = (payload.baseline_commit or read_repo_head(REPO_DIR, fresh=True))[:64]

    def _add(fp: str, source: str, title: str, summary: str, tags: list[str], sev: str, metrics: dict, files: list[dict]):
        nonlocal skipped
        fp = fp[:191]
        if fp in existing_fps:
            skipped += 1
            return
        for loc in files:
            sym = loc.get("symbol", "")
            if sym and (loc["file_path"], sym) in existing_syms:
                skipped += 1
                return
        tool = fp.split(":", 1)[0]
        if made[tool] >= payload.limit_per_tool:
            left[tool] += 1
            return
        made[tool] += 1
        lead = Lead(
            fingerprint=fp,
            source=source[:128],
            status="new",
            title=title[:255],
            summary=summary,
            suggested_tags=",".join(tags),
            severity=sev,
            baseline_commit=commit_sha,
            metrics_json=json.dumps(metrics),
        )
        db.add(lead)
        db.flush()
        for loc in files:
            lead.files.append(
                LeadFile(
                    file_path=loc["file_path"][:255],
                    crate_name=(loc.get("crate_name") or _crate_from_path(loc["file_path"]))[:64],
                    start_line=loc.get("start_line"),
                    end_line=loc.get("end_line"),
                    symbol=loc.get("symbol", "")[:128],
                )
            )
            if loc.get("symbol"):
                existing_syms.add((loc["file_path"], loc["symbol"]))
        existing_fps.add(fp)
        created_ids.append(lead.id)

    if "crap" in payload.tools:
        for r in read_crap_reports(REPORTS_DIR):
            score = float(r.get("crap") or 0.0)
            cov = float(r.get("coverage") or 0.0)
            cc = float(r.get("cyclomatic") or 0.0)
            if score < payload.min_crap or cov >= payload.max_coverage:
                continue
            _add(
                fp=f"crap:{r['file']}:{r['symbol']}",
                source=r["source"],
                title=f"High CRAP ({score:.1f}) in `{r['symbol']}` ({r['crate']})",
                summary=f"CRAP={score:.2f}, CC={cc:.0f}, coverage={cov:.1f}% at `{r['file']}:{r['line']}`",
                tags=["bug", "test-gap"],
                sev="high" if score >= 60 else "medium",
                metrics=r,
                files=[{"file_path": r["file"], "crate_name": r["crate"], "start_line": r["line"], "end_line": r["line"], "symbol": r["symbol"]}],
            )

    if "rca" in payload.tools:
        crap_by_sym: dict[tuple[str, str], list[dict]] = defaultdict(list)
        for cr in read_crap_reports(REPORTS_DIR):
            crap_by_sym[(cr["file"], cr["symbol"])].append(cr)

        for r in read_rca_reports(REPORTS_DIR):
            cog = float(r.get("cognitive") or 0.0)
            if cog < payload.min_cognitive:
                continue
            metrics = dict(r)
            summary = f"Cognitive={cog:.0f}, CC={r['cyclomatic']:.0f}, PLOC={r['ploc']:.0f} at `{r['file']}:{r['line']}-{r['end_line']}`"
            tags = ["debt"]
            cands = crap_by_sym.get((r["file"], r["symbol"]))
            if cands:
                rline = r.get("line")
                best = min(
                    cands,
                    key=lambda c: (
                        abs(int(c["line"]) - int(rline))
                        if rline is not None and c.get("line") is not None
                        else 10**9,
                        -float(c.get("crap") or 0.0),
                    ),
                )
                crap_val = float(best.get("crap") or 0.0)
                crap_cov = best.get("coverage")
                crap_cc = float(best.get("cyclomatic") or 0.0)
                metrics["crap"] = crap_val
                metrics["crap_coverage"] = crap_cov
                metrics["crap_cyclomatic"] = crap_cc
                metrics["crap_source"] = best.get("source", "")
                cov_txt = f"{float(crap_cov):.1f}%" if crap_cov is not None else "n/a"
                summary += f" | CRAP={crap_val:.1f}, lib_cov={cov_txt} ({best.get('source', '')})"
                if crap_cov is not None and float(crap_cov) < 80.0:
                    tags.append("test-gap")
            _add(
                fp=f"rca:{r['file']}:{r['symbol']}",
                source="rust-code-analysis",
                title=f"High cognitive complexity ({cog:.0f}) in `{r['symbol']}` ({r['crate']})",
                summary=summary,
                tags=tags,
                sev="high" if cog >= 50 else "medium",
                metrics=metrics,
                files=[{"file_path": r["file"], "crate_name": r["crate"], "start_line": r["line"], "end_line": r["end_line"], "symbol": r["symbol"]}],
            )

    if "jscpd" in payload.tools:
        for r in read_jscpd_reports(REPORTS_DIR):
            lines = int(r.get("lines") or 0)
            if lines < payload.min_lines or r["similarity"] < payload.min_similarity:
                continue
            a, b = sorted((r["file_a"], r["file_b"]))
            _add(
                fp=f"jscpd:{r['digest']}:{a}:{b}",
                source=r["source"],
                title=f"Code clone ({lines} lines) in `{r['file_a']}` & `{r['file_b']}`",
                summary=f"{lines} lines ({r['tokens']} tokens, {r['similarity']:.0%} alike): `{r['file_a']}:{r['start_a']}-{r['end_a']}` <-> `{r['file_b']}:{r['start_b']}-{r['end_b']}`",
                tags=["clone"],
                sev="low",
                metrics=r,
                files=[
                    {"file_path": r["file_a"], "start_line": r["start_a"], "end_line": r["end_a"]},
                    {"file_path": r["file_b"], "start_line": r["start_b"], "end_line": r["end_b"]},
                ],
            )

    db.commit()
    return {"created_count": len(created_ids), "created_ids": created_ids, "skipped_existing": skipped, "left_over": dict(left)}


# ─────────────────────────── BUNDLES, RELATIONS, OVERLAPS, COLLISIONS ───────────────────────────


@app.post("/api/findings/{bundle_ref}/bundle", response_model=FindingDetail)
def bundle_findings(bundle_ref: str, payload: BundleRequest, db: Session = Depends(get_db)):
    bundle_id = _resolve_finding_id(db, bundle_ref)
    head = db.scalar(
        select(Finding)
        .where(Finding.id == bundle_id)
        .options(selectinload(Finding.crates), selectinload(Finding.files))
    )
    if not head:
        raise HTTPException(status_code=404, detail=f"Bundle parent #{bundle_id} not found")

    head_crates = {c.crate_name for c in head.crates}
    head_locs = {(loc.file_path, loc.start_line, loc.end_line) for loc in head.files}
    attached: list[int] = []
    for cid in payload.child_ids:
        _validate_parent(db, cid, bundle_id)
        child = db.scalar(
            select(Finding)
            .where(Finding.id == cid)
            .options(selectinload(Finding.crates), selectinload(Finding.files))
        )
        if not child:
            raise HTTPException(status_code=404, detail=f"Sub-finding #{cid} not found")
        child.parent_id = bundle_id
        attached.append(cid)
        if payload.merge_files:
            for c in child.crates:
                if c.crate_name not in head_crates:
                    head.crates.append(FindingCrate(crate_name=c.crate_name))
                    head_crates.add(c.crate_name)
            for loc in child.files:
                key = (loc.file_path, loc.start_line, loc.end_line)
                if key not in head_locs:
                    head.files.append(
                        FindingFile(
                            file_path=loc.file_path,
                            crate_name=loc.crate_name,
                            start_line=loc.start_line,
                            end_line=loc.end_line,
                            symbol=loc.symbol,
                            note=loc.note or f"from #{cid}",
                        )
                    )
                    head_locs.add(key)

    if attached:
        head.events.append(
            FindingEvent(
                event_type="bundled",
                summary=f"Bundled sub-findings: {', '.join(f'#{c}' for c in attached)}"[:255],
            )
        )
    db.commit()
    return get_finding(str(bundle_id), db)


@app.post("/api/findings/{child_ref}/unbundle", response_model=FindingDetail)
def unbundle_finding(child_ref: str, db: Session = Depends(get_db)):
    cid = _resolve_finding_id(db, child_ref)
    f = db.get(Finding, cid)
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{cid} not found")
    old = f.parent_id
    f.parent_id = None
    if old is not None:
        f.events.append(FindingEvent(event_type="unbundled", summary=f"Removed from bundle #{old}"))
    db.commit()
    return get_finding(str(cid), db)


@app.get("/api/bundles")
def list_bundles(
    include_resolved: bool = False,
    bundled_only: bool = False,
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(Finding).options(
            *WITHOUT_WRITE_UP, selectinload(Finding.tags), selectinload(Finding.crates), selectinload(Finding.files)
        )
    ).all()
    ctx = _heat_context(db)
    allowed = set(ACTIVE_STATUSES) | (RESOLVED_STATUSES if include_resolved else set())

    by_id: dict[int, dict] = {}
    children_of: dict[int, list[int]] = defaultdict(list)
    for f in rows:
        if f.status not in allowed:
            continue
        heat = _compute_heat(f, ctx)
        by_id[f.id] = {
            "id": f.id,
            "legacy_id": f.legacy_id,
            "title": f.title,
            "status": f.status,
            "severity": f.severity,
            "tags": sorted(t.tag for t in f.tags),
            "heat_score": heat.score,
            "pr_number": f.pr_number,
            "parent_id": f.parent_id,
            "crates": sorted(c.crate_name for c in f.crates),
            "file_count": len(f.files),
            "children": [],
        }

    roots: list[dict] = []
    for fid, node in by_id.items():
        pid = node["parent_id"]
        if pid is not None and pid in by_id:
            children_of[pid].append(fid)
        else:
            roots.append(node)

    def _attach(node: dict) -> dict:
        kids = [_attach(by_id[cid]) for cid in sorted(children_of.get(node["id"], []))]
        kids.sort(key=lambda c: (-c["heat_score"], c["id"]))
        node["children"] = kids
        return node

    tree = [_attach(r) for r in roots]
    if bundled_only:
        tree = [r for r in tree if r["children"]]
    tree.sort(key=lambda r: (-len(r["children"]), -r["heat_score"], r["id"]))
    return tree


@app.get("/api/findings/{finding_ref}/deps")
def get_finding_deps(finding_ref: str, db: Session = Depends(get_db)):
    """Full recursive dependency tree (prerequisites below, dependents above) and topological
    execution order for parting out a monolith or complex finding into ordered work items."""
    root_id = _resolve_finding_id(db, finding_ref)
    rows = db.scalars(
        select(Finding).options(
            selectinload(Finding.tags),
            selectinload(Finding.crates),
            selectinload(Finding.pr_links).selectinload(FindingPr.pull),
        )
    ).all()
    by_id: dict[int, Finding] = {f.id: f for f in rows}
    if root_id not in by_id:
        raise HTTPException(status_code=404, detail=f"Finding #{root_id} not found")

    ctx = _heat_context(db)
    dep_rows = db.scalars(
        select(FindingRelation).where(FindingRelation.kind == "depends_on").order_by(FindingRelation.id)
    ).all()
    prereqs_of: dict[int, list[FindingRelation]] = defaultdict(list)
    dependents_of: dict[int, list[FindingRelation]] = defaultdict(list)
    for rel in dep_rows:
        if rel.from_id in by_id and rel.to_id in by_id:
            prereqs_of[rel.from_id].append(rel)
            dependents_of[rel.to_id].append(rel)

    def _node_base(fid: int, rel: FindingRelation | None = None) -> dict:
        f = by_id[fid]
        heat = _compute_heat(f, ctx)
        prs = [
            {
                "number": link.pr_number,
                "role": link.role,
                "state": link.pull.state if link.pull else "",
                "landed": bool(link.pull and has_landed(link.pull)),
                "note": link.note,
            }
            for link in sorted(f.pr_links, key=lambda x: (x.role != "fixes", x.pr_number))
        ]
        waits_prs = sorted(set(ctx.waits_for.get(fid, [])))
        ready_now = (f.status not in RESOLVED_STATUSES) and not heat.blocked
        return {
            "id": f.id,
            "legacy_id": f.legacy_id,
            "title": f.title,
            "status": f.status,
            "severity": f.severity,
            "heat_score": heat.score,
            "blocked": heat.blocked,
            "ready_now": ready_now,
            "tags": sorted(t.tag for t in f.tags),
            "crates": sorted(c.crate_name for c in f.crates),
            "prs": prs,
            "waits_for_prs": waits_prs,
            "relation_id": rel.id if rel else None,
            "reason": rel.reason if rel else "",
        }

    def _walk(fid: int, adj: dict[int, list[FindingRelation]], path: set[int], expanded: set[int], rel: FindingRelation | None = None) -> dict:
        node = _node_base(fid, rel)
        if fid in expanded:
            node["already_shown"] = True
            node["children"] = []
            return node
        node["already_shown"] = False
        expanded.add(fid)
        kids: list[dict] = []
        for edge in adj.get(fid, []):
            nxt = edge.to_id if adj is prereqs_of else edge.from_id
            if nxt in path:
                continue
            kids.append(_walk(nxt, adj, path | {nxt}, expanded, edge))
        kids.sort(key=lambda c: (c["status"] in RESOLVED_STATUSES, not c["ready_now"], -c["heat_score"], c["id"]))
        node["children"] = kids
        return node

    prereq_expanded: set[int] = {root_id}
    prerequisites = [
        _walk(edge.to_id, prereqs_of, {root_id, edge.to_id}, prereq_expanded, edge)
        for edge in prereqs_of.get(root_id, [])
    ]
    prerequisites.sort(key=lambda c: (c["status"] in RESOLVED_STATUSES, not c["ready_now"], -c["heat_score"], c["id"]))

    dep_expanded: set[int] = {root_id}
    dependents = [
        _walk(edge.from_id, dependents_of, {root_id, edge.from_id}, dep_expanded, edge)
        for edge in dependents_of.get(root_id, [])
    ]
    dependents.sort(key=lambda c: (c["status"] in RESOLVED_STATUSES, -c["heat_score"], c["id"]))

    # Topological execution order (post-order DFS over prerequisites -> root)
    all_prereq_ids: set[int] = set()
    topo_ids: list[int] = []
    visited: set[int] = set()

    def _topo(fid: int, stack: set[int]) -> None:
        if fid in visited:
            return
        visited.add(fid)
        edges = sorted(
            prereqs_of.get(fid, []),
            key=lambda e: (-_compute_heat(by_id[e.to_id], ctx).score, e.to_id),
        )
        for edge in edges:
            nxt = edge.to_id
            if nxt not in stack:
                all_prereq_ids.add(nxt)
                _topo(nxt, stack | {nxt})
        topo_ids.append(fid)

    _topo(root_id, {root_id})
    execution_order = [
        _node_base(fid)
        for fid in topo_ids
        if fid == root_id or by_id[fid].status not in RESOLVED_STATUSES
    ]

    done_prereqs = sum(1 for pid in all_prereq_ids if by_id[pid].status in RESOLVED_STATUSES)
    open_prereqs = len(all_prereq_ids) - done_prereqs
    ready_now_ids = sorted(
        pid for pid in all_prereq_ids
        if by_id[pid].status not in RESOLVED_STATUSES and not _compute_heat(by_id[pid], ctx).blocked
    )

    return {
        "root": _node_base(root_id),
        "progress": {
            "total_prereqs": len(all_prereq_ids),
            "done_prereqs": done_prereqs,
            "open_prereqs": open_prereqs,
            "ready_now_ids": ready_now_ids,
        },
        "prerequisites": prerequisites,
        "dependents": dependents,
        "execution_order": execution_order,
    }


def _depends_on(db: Session, start: int, target: int) -> bool:
    """Whether `start` needs `target`, directly or through others."""
    todo, seen = [start], {start}
    while todo:
        for nxt in db.scalars(
            select(FindingRelation.to_id).where(
                FindingRelation.from_id == todo.pop(), FindingRelation.kind == "depends_on"
            )
        ):
            if nxt == target:
                return True
            if nxt not in seen:
                seen.add(nxt)
                todo.append(nxt)
    return False


@app.post("/api/relations", status_code=201)
def add_relation(rel: RelationIn, db: Session = Depends(get_db)):
    if rel.from_id == rel.to_id:
        raise HTTPException(status_code=400, detail="Cannot relate a finding to itself")
    for fid in (rel.from_id, rel.to_id):
        if not db.get(Finding, fid):
            raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")
    if rel.kind == "depends_on" and _depends_on(db, rel.to_id, rel.from_id):
        raise HTTPException(400, f"#{rel.to_id} already depends on #{rel.from_id}, so neither could start")
    existing = db.scalar(
        select(FindingRelation).where(
            FindingRelation.from_id == rel.from_id,
            FindingRelation.to_id == rel.to_id,
            FindingRelation.kind == rel.kind,
        )
    )
    if existing:
        existing.reason = rel.reason[:255]
        db.commit()
        return {"id": existing.id, "updated": True}
    row = FindingRelation(
        from_id=rel.from_id, to_id=rel.to_id, kind=rel.kind, reason=rel.reason[:255]
    )
    db.add(row)
    db.add(
        FindingEvent(
            finding_id=rel.from_id,
            event_type="relation",
            summary=f"{rel.kind} -> #{rel.to_id}" + (f" ({rel.reason})" if rel.reason else "")[:200],
        )
    )
    db.commit()
    db.refresh(row)
    return {"id": row.id, "created": True}


@app.delete("/api/relations/{rel_id}", status_code=204)
def delete_relation(rel_id: int, db: Session = Depends(get_db)):
    row = db.get(FindingRelation, rel_id)
    if not row:
        raise HTTPException(status_code=404, detail="Relation not found")
    db.delete(row)
    db.commit()


@app.get("/api/relations")
def list_relations(kind: str | None = None, db: Session = Depends(get_db)):
    """The relations between findings, all or those of one `kind`. `created_at` is when the
    relation was added, in UTC."""
    stmt = select(FindingRelation).options(
        selectinload(FindingRelation.from_finding), selectinload(FindingRelation.to_finding)
    )
    if kind:
        stmt = stmt.where(FindingRelation.kind == kind)
    rows = db.scalars(stmt.order_by(FindingRelation.kind, FindingRelation.from_id)).all()
    return [
        {
            "id": r.id,
            "from_id": r.from_id,
            "from_title": r.from_finding.title,
            "from_status": r.from_finding.status,
            "kind": r.kind,
            "to_id": r.to_id,
            "to_title": r.to_finding.title,
            "to_status": r.to_finding.status,
            "reason": r.reason,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@app.get("/api/overlaps")
def list_overlaps(active_only: bool = True, file: str | None = None, db: Session = Depends(get_db)):
    stmt = select(FindingFile).options(selectinload(FindingFile.finding))
    if file:
        stmt = stmt.where(FindingFile.file_path.ilike(f"%{file}%"))
    locs = db.scalars(stmt).all()

    by_file: dict[str, list[FindingFile]] = defaultdict(list)
    for loc in locs:
        if active_only and loc.finding.status not in ACTIVE_STATUSES:
            continue
        by_file[loc.file_path].append(loc)

    groups = []
    for fpath, entries in by_file.items():
        if len({e.finding_id for e in entries}) < 2:
            continue
        line_collision = any(
            a.finding_id != b.finding_id
            and _ranges_overlap(a.start_line, a.end_line, b.start_line, b.end_line)
            for i, a in enumerate(entries)
            for b in entries[i + 1 :]
        )
        spans: dict[int, list[str]] = defaultdict(list)
        for e in entries:
            spans[e.finding_id].append(_format_span(e.start_line, e.end_line))
        seen: set[int] = set()
        items = []
        for e in entries:
            if e.finding_id in seen:
                continue
            seen.add(e.finding_id)
            items.append(
                {
                    "id": e.finding_id,
                    "legacy_id": e.finding.legacy_id,
                    "title": e.finding.title,
                    "status": e.finding.status,
                    "pr_number": e.finding.pr_number,
                    "lines": ", ".join(dict.fromkeys(spans[e.finding_id])),
                }
            )
        groups.append(
            {
                "file_path": fpath,
                "crate_name": entries[0].crate_name,
                "finding_count": len(items),
                "line_overlap": line_collision,
                "findings": items,
            }
        )
    groups.sort(key=lambda g: (not g["line_overlap"], -g["finding_count"], g["file_path"]))
    return groups


@app.get("/api/collisions")
def lead_finding_collisions(db: Session = Depends(get_db)):
    """Detect `new` Leads that point to the same symbol or overlapping lines as an active Finding."""
    lead_locs = db.scalars(
        select(LeadFile)
        .join(Lead, Lead.id == LeadFile.lead_id)
        .where(Lead.status == "new")
        .options(selectinload(LeadFile.lead))
    ).all()
    if not lead_locs:
        return []
    paths = {ll.file_path for ll in lead_locs}
    finding_locs = db.scalars(
        select(FindingFile)
        .join(Finding, Finding.id == FindingFile.finding_id)
        .where(FindingFile.file_path.in_(paths), Finding.status.in_(ACTIVE_STATUSES))
        .options(selectinload(FindingFile.finding))
    ).all()
    by_path: dict[str, list[FindingFile]] = defaultdict(list)
    for fl in finding_locs:
        by_path[fl.file_path].append(fl)

    out = []
    seen: set[tuple[int, int, str]] = set()
    for ll in lead_locs:
        for fl in by_path.get(ll.file_path, []):
            same_sym = bool(ll.symbol and fl.symbol and ll.symbol == fl.symbol)
            line_ov = _ranges_overlap(ll.start_line, ll.end_line, fl.start_line, fl.end_line)
            if not (same_sym or line_ov):
                continue
            key = (ll.lead_id, fl.finding_id, ll.file_path)
            if key in seen:
                continue
            seen.add(key)
            out.append(
                {
                    "file_path": ll.file_path,
                    "reason": "same symbol" if same_sym else "overlapping lines",
                    "lead": {
                        "id": ll.lead_id,
                        "title": ll.lead.title,
                        "source": ll.lead.source,
                        "lines": _format_span(ll.start_line, ll.end_line),
                    },
                    "finding": {
                        "id": fl.finding_id,
                        "legacy_id": fl.finding.legacy_id,
                        "title": fl.finding.title,
                        "status": fl.finding.status,
                        "lines": _format_span(fl.start_line, fl.end_line),
                    },
                }
            )
    return out


@app.get("/api/stats")
def stats(db: Session = Depends(get_db)):
    """The numbers for an overview. `top_active_crates` are the 20 crates with the most unfinished
    findings. `crates_all` is every crate that a finding names, by name: `active` counts its
    unfinished findings, `total` all of them."""
    by_status = dict(
        db.execute(select(Finding.status, func.count(Finding.id)).group_by(Finding.status)).all()
    )
    by_tag = dict(
        db.execute(select(FindingTag.tag, func.count(FindingTag.id)).group_by(FindingTag.tag)).all()
    )
    new_leads = db.scalar(select(func.count(Lead.id)).where(Lead.status == "new")) or 0
    by_crate = db.execute(
        select(FindingCrate.crate_name, func.count(FindingCrate.id))
        .join(Finding, Finding.id == FindingCrate.finding_id)
        .where(Finding.status.in_(ACTIVE_STATUSES))
        .group_by(FindingCrate.crate_name)
        .order_by(func.count(FindingCrate.id).desc())
        .limit(20)
    ).all()
    crates_all = db.execute(
        select(
            FindingCrate.crate_name,
            func.sum(case((Finding.status.in_(ACTIVE_STATUSES), 1), else_=0)),
            func.count(FindingCrate.id),
        )
        .join(Finding, Finding.id == FindingCrate.finding_id)
        .group_by(FindingCrate.crate_name)
    ).all()
    return {
        "total_findings": sum(by_status.values()),
        "new_leads": new_leads,
        "repo_head": read_repo_head(REPO_DIR),
        "by_status": by_status,
        "by_tag": by_tag,
        "top_active_crates": [{"crate": c, "count": n} for c, n in by_crate],
        "overlapping_files": len(list_overlaps(active_only=True, db=db)),
        # MariaDB gives a sum as a decimal
        "crates_all": [{"name": c, "active": int(a), "total": n} for c, a, n in sorted(crates_all)],
    }


@app.post("/api/import/md")
def trigger_import_md(overwrite: bool = False, db: Session = Depends(get_db)):
    return import_markdown_dir(db, FINDINGS_MD_DIR, overwrite=overwrite)


@app.post("/api/migrate/sqlite")
def trigger_migrate_sqlite(db: Session = Depends(get_db)):
    return migrate_from_sqlite(db, LEGACY_SQLITE_PATH)


@app.get("/api/export/md/{finding_ref}", response_class=PlainTextResponse)
def export_one_md(finding_ref: str, db: Session = Depends(get_db)):
    fid = _resolve_finding_id(db, finding_ref)
    f = db.scalar(
        select(Finding)
        .where(Finding.id == fid)
        .options(
            selectinload(Finding.tags), selectinload(Finding.crates), selectinload(Finding.files)
        )
    )
    if not f:
        raise HTTPException(status_code=404, detail=f"Finding #{fid} not found")
    return export_finding_md(f)


@app.get("/api/reports/summary")
def reports_summary(limit: int = Query(default=25, ge=1, le=100)):
    return {
        "crap": read_crap_reports(REPORTS_DIR, limit=limit),
        "rca": read_rca_reports(REPORTS_DIR, limit=limit),
        "jscpd": read_jscpd_reports(REPORTS_DIR, limit=limit),
    }


# ─────────────────────────── SLOW-TEST BASELINES ───────────────────────────


def _to_baseline_out(b: TestBaseline) -> TestBaselineOut:
    return TestBaselineOut(
        id=b.id,
        crate_name=b.crate_name,
        test_name=b.test_name,
        profile=b.profile,
        verdict=b.verdict,  # type: ignore[arg-type]
        expected_max_seconds=b.expected_max_seconds,
        last_observed_seconds=b.last_observed_seconds,
        last_seen_commit=b.last_seen_commit,
        reason=b.reason,
        updated_at=b.updated_at,
    )


@app.get("/api/test-baselines", response_model=list[TestBaselineOut])
def list_test_baselines(
    crate: str | None = None,
    verdict: str | None = None,
    profile: str | None = None,
    db: Session = Depends(get_db),
):
    stmt = select(TestBaseline)
    if crate:
        stmt = stmt.where(TestBaseline.crate_name == crate)
    if verdict:
        stmt = stmt.where(TestBaseline.verdict == verdict)
    if profile:
        stmt = stmt.where(TestBaseline.profile == profile)
    rows = db.scalars(stmt.order_by(TestBaseline.crate_name, TestBaseline.test_name)).all()
    return [_to_baseline_out(r) for r in rows]


@app.post("/api/test-baselines", response_model=TestBaselineOut, status_code=201)
def upsert_test_baseline(payload: TestBaselineIn, db: Session = Depends(get_db)):
    commit = (payload.last_seen_commit or read_repo_head(REPO_DIR, fresh=True))[:64]
    existing = db.scalar(
        select(TestBaseline).where(
            TestBaseline.crate_name == payload.crate_name[:64],
            TestBaseline.test_name == payload.test_name[:191],
            TestBaseline.profile == payload.profile[:32],
        )
    )
    if existing:
        existing.verdict = payload.verdict
        existing.expected_max_seconds = payload.expected_max_seconds
        if payload.last_observed_seconds is not None:
            existing.last_observed_seconds = payload.last_observed_seconds
        if commit:
            existing.last_seen_commit = commit
        if payload.reason:
            existing.reason = payload.reason[:255]
        db.commit()
        db.refresh(existing)
        return _to_baseline_out(existing)

    row = TestBaseline(
        crate_name=payload.crate_name[:64],
        test_name=payload.test_name[:191],
        profile=payload.profile[:32],
        verdict=payload.verdict,
        expected_max_seconds=payload.expected_max_seconds,
        last_observed_seconds=payload.last_observed_seconds,
        last_seen_commit=commit,
        reason=payload.reason[:255],
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _to_baseline_out(row)


@app.delete("/api/test-baselines/{baseline_id}", status_code=204)
def delete_test_baseline(baseline_id: int, db: Session = Depends(get_db)):
    row = db.get(TestBaseline, baseline_id)
    if not row:
        raise HTTPException(status_code=404, detail="Test baseline not found")
    db.delete(row)
    db.commit()


@app.post("/api/test-baselines/observe")
def observe_slow_test(payload: ObserveSlowTestIn, db: Session = Depends(get_db)):
    """Record a slow test observation. Suppresses known `expected_slow` tests within ceiling,
    flags regressions above ceiling, and emits fingerprinted Leads for unknown slow tests."""
    commit = (payload.baseline_commit or read_repo_head(REPO_DIR, fresh=True))[:64]
    crate = payload.crate_name[:64]
    tname = payload.test_name[:191]
    prof = payload.profile[:32]

    baseline = db.scalar(
        select(TestBaseline).where(
            TestBaseline.crate_name == crate,
            TestBaseline.test_name == tname,
            TestBaseline.profile == prof,
        )
    )
    if baseline:
        baseline.last_observed_seconds = payload.seconds
        if commit:
            baseline.last_seen_commit = commit
        if baseline.verdict == "expected_slow" and payload.seconds <= baseline.expected_max_seconds:
            db.commit()
            return {
                "action": "suppressed_expected_slow",
                "baseline_id": baseline.id,
                "expected_max_seconds": baseline.expected_max_seconds,
            }
        if baseline.verdict == "expected_slow" and payload.seconds > baseline.expected_max_seconds:
            db.commit()
            fp = f"slow-regression:{crate}:{tname}:{commit or 'head'}"[:191]
            lead = create_lead(
                LeadCreate(
                    title=f"Slowdown regression ({payload.seconds:.1f}s > {baseline.expected_max_seconds:.0f}s): `{tname}`"
                    + (f" ({crate})" if crate else ""),
                    summary=(
                        f"Previously expected_slow (<= {baseline.expected_max_seconds:.0f}s: {baseline.reason or 'no reason'}), "
                        f"now observed at {payload.seconds:.1f}s under `{prof}`."
                    ),
                    source=f"cargo-test-timing ({prof})",
                    severity="high",
                    baseline_commit=commit,
                    suggested_tags=["perf", "slow-test", "regression"],
                    fingerprint=fp,
                    metrics_json=json.dumps(
                        {"test": tname, "seconds": payload.seconds, "profile": prof, "expected_max_seconds": baseline.expected_max_seconds}
                    ),
                    files=[payload.file] if payload.file else [],
                ),
                db,
            )
            return {"action": "regression_lead", "lead_id": lead.id, "baseline_id": baseline.id}

    fp = f"slow-test:{crate}:{tname}"[:191]
    lead = create_lead(
        LeadCreate(
            title=f"Slow test (>={payload.seconds:.0f}s): `{tname}`" + (f" ({crate})" if crate else ""),
            summary=(
                f"Observed running >= {payload.seconds:.1f}s during `{prof}` run"
                + (f" ({payload.log_name})" if payload.log_name else "")
                + ". Triage: mark expected-slow or promote to a `perf` Finding."
            ),
            source=f"cargo-test-timing ({prof})",
            severity="medium" if payload.seconds >= 60 else "low",
            baseline_commit=commit,
            suggested_tags=["perf", "slow-test"],
            fingerprint=fp,
            metrics_json=json.dumps(
                {"crate": crate, "test": tname, "seconds": payload.seconds, "profile": prof}
            ),
            files=[payload.file] if payload.file else [],
        ),
        db,
    )
    return {"action": "lead", "lead_id": lead.id, "lead_status": lead.status}


@app.post("/api/leads/{lead_id}/expect-slow", response_model=TestBaselineOut)
def mark_lead_expected_slow(
    lead_id: int, payload: ExpectSlowRequest | None = None, db: Session = Depends(get_db)
):
    """Register a slow-test Lead in `test_baselines` as `expected_slow` and dismiss the Lead."""
    lead = db.scalar(select(Lead).where(Lead.id == lead_id).options(selectinload(Lead.files)))
    if not lead:
        raise HTTPException(status_code=404, detail=f"Lead L-{lead_id} not found")
    p = payload or ExpectSlowRequest()
    meta = {}
    if lead.metrics_json:
        try:
            meta = json.loads(lead.metrics_json)
        except json.JSONDecodeError:
            meta = {}
    test_name = str(meta.get("test") or lead.title)[:191]
    seconds = float(meta.get("seconds") or 60.0)
    profile = str(meta.get("profile") or "llvm-cov")[:32]
    crate = str(meta.get("crate") or (lead.files[0].crate_name if lead.files else ""))[:64]
    max_s = p.max_seconds if p.max_seconds is not None else round(max(seconds * 1.5, 90.0), 1)

    baseline = upsert_test_baseline(
        TestBaselineIn(
            crate_name=crate,
            test_name=test_name,
            profile=profile,
            verdict="expected_slow",
            expected_max_seconds=max_s,
            last_observed_seconds=seconds,
            last_seen_commit=lead.baseline_commit or read_repo_head(REPO_DIR, fresh=True),
            reason=p.reason or "Marked slow on purpose",
        ),
        db,
    )
    lead.status = "dismissed"
    lead.status_reason = f"Expected to be slow: {p.reason}" if p.reason else "Expected to be slow"
    db.commit()
    return baseline


# ─────────────────────────── shape benchmarks ───────────────────────────


def _to_bench_out(r: BenchRun) -> BenchRunOut:
    return BenchRunOut(
        id=r.id,
        case_name=r.case_name,
        params_key=r.params_key,
        mode=r.mode,
        suite=r.suite,
        commit_sha=r.commit_sha,
        outcome=r.outcome,
        wall_ms=r.wall_ms,
        work=r.work,
        faces=r.faces,
        edges=r.edges,
        us_per_work=r.us_per_work,
        ms_per_face=r.ms_per_face,
        created_at=r.created_at,
    )


@app.post("/api/bench/ingest")
def ingest_bench_runs(payload: BenchIngestRequest, db: Session = Depends(get_db)):
    """Upsert shape benchmark results for a commit, detect regressions against the previous
    commit, and emit fingerprinted `perf` Leads for slow outliers, timeouts, or regressions."""
    commit = (payload.commit_sha or read_repo_head(REPO_DIR, fresh=True))[:64]
    suite = payload.suite[:32]
    recorded = 0
    leads_emitted = 0
    suppressed = 0
    regressions: list[dict] = []

    for s in payload.samples:
        cname = s.case_name[:96]
        pkey = (s.params_key or "default")[:191]
        mode = (s.mode or "sample")[:16]
        us_per_work = round((s.wall_ms * 1000.0) / s.work, 4) if s.work > 0 else None
        ms_per_face = round(s.wall_ms / s.faces, 4) if s.faces and s.faces > 0 else None
        detail_str = json.dumps({"script_path": s.script_path, **s.detail}) if (s.script_path or s.detail) else ""

        # Look up the most recent run from a different commit for regression comparison
        prev = db.scalar(
            select(BenchRun)
            .where(
                BenchRun.case_name == cname,
                BenchRun.params_key == pkey,
                BenchRun.mode == mode,
                BenchRun.commit_sha != commit,
            )
            .order_by(BenchRun.created_at.desc(), BenchRun.id.desc())
            .limit(1)
        )

        existing = db.scalar(
            select(BenchRun).where(
                BenchRun.case_name == cname,
                BenchRun.params_key == pkey,
                BenchRun.mode == mode,
                BenchRun.commit_sha == commit,
            )
        )
        if existing:
            existing.suite = suite
            existing.outcome = s.outcome[:32]
            existing.wall_ms = s.wall_ms
            existing.work = s.work
            existing.faces = s.faces
            existing.edges = s.edges
            existing.us_per_work = us_per_work
            existing.ms_per_face = ms_per_face
            existing.detail_json = detail_str
        else:
            db.add(
                BenchRun(
                    case_name=cname,
                    params_key=pkey,
                    mode=mode,
                    suite=suite,
                    commit_sha=commit,
                    outcome=s.outcome[:32],
                    wall_ms=s.wall_ms,
                    work=s.work,
                    faces=s.faces,
                    edges=s.edges,
                    us_per_work=us_per_work,
                    ms_per_face=ms_per_face,
                    detail_json=detail_str,
                )
            )
        recorded += 1

        reg_reasons: list[str] = []
        if prev is not None:
            if (
                prev.work > 0
                and s.work >= 10_000
                and s.work > prev.work * payload.regression_work_ratio
            ):
                ratio = s.work / prev.work
                reg_reasons.append(f"work {prev.work:,} -> {s.work:,} ({ratio:.2f}x vs {prev.commit_sha})")
            if (
                prev.wall_ms > 0
                and s.wall_ms >= 100.0
                and (s.wall_ms - prev.wall_ms) >= 50.0
                and s.wall_ms > prev.wall_ms * payload.regression_wall_ratio
            ):
                ratio = s.wall_ms / prev.wall_ms
                reg_reasons.append(f"wall {prev.wall_ms:.1f}ms -> {s.wall_ms:.1f}ms ({ratio:.2f}x vs {prev.commit_sha})")
            if prev.outcome != "timeout" and s.outcome == "timeout":
                reg_reasons.append(f"newly timed out (was {prev.wall_ms:.1f}ms at {prev.commit_sha})")

        if reg_reasons:
            regressions.append(
                {
                    "case_name": cname,
                    "params_key": pkey,
                    "mode": mode,
                    "wall_ms": s.wall_ms,
                    "work": s.work,
                    "prev_commit": prev.commit_sha if prev else "",
                    "reasons": reg_reasons,
                }
            )

        if not payload.emit_leads:
            continue

        is_timeout = s.outcome == "timeout"
        is_slow = s.wall_ms >= payload.slow_ms_threshold or s.work >= payload.slow_work_threshold
        if not (is_timeout or is_slow or reg_reasons):
            continue

        # Check test_baselines for expected_slow suppression
        tname = f"{cname} [{pkey}] ({mode})"[:191]
        baseline = db.scalar(
            select(TestBaseline).where(
                TestBaseline.crate_name == "scx-lab",
                TestBaseline.test_name == tname,
                TestBaseline.profile == "bench",
            )
        )
        secs = s.wall_ms / 1000.0
        if baseline:
            baseline.last_observed_seconds = secs
            if commit:
                baseline.last_seen_commit = commit
            if baseline.verdict == "expected_slow" and secs <= baseline.expected_max_seconds and not reg_reasons:
                suppressed += 1
                continue

        tags = ["perf", "bench"]
        if reg_reasons:
            tags.append("regression")
        if is_timeout:
            tags.append("timeout")
        sev = "high" if (is_timeout or reg_reasons or s.wall_ms >= 5000.0 or s.work >= 2_000_000) else "medium"
        fp = f"bench:{cname}:{pkey}:{mode}"[:191]
        repro = f"scx-lab run {cname}" + ("" if pkey == "default" else f" {pkey.replace(',', ' ')}") + f" --mode {mode}"
        extra = f" REGRESSION: {'; '.join(reg_reasons)}." if reg_reasons else ""
        files = [FileLocationIn(file_path=s.script_path, crate_name="scx-lab")] if s.script_path else []
        create_lead(
            LeadCreate(
                title=f"Slow shape ({s.wall_ms:.0f}ms, {s.work:,} work): `{cname}` [{pkey}] ({mode})",
                summary=(
                    f"Outcome={s.outcome}, wall={s.wall_ms:.1f}ms, work={s.work:,}"
                    + (f", {us_per_work:.2f} us/work" if us_per_work is not None else "")
                    + (f", faces={s.faces}" if s.faces is not None else "")
                    + f".{extra} Repro: `{repro}`"
                ),
                source=f"scx-bench ({suite})",
                severity=sev,
                baseline_commit=commit,
                suggested_tags=tags,
                fingerprint=fp,
                metrics_json=json.dumps(
                    {
                        "crate": "scx-lab",
                        "test": tname,
                        "seconds": secs,
                        "profile": "bench",
                        "case_name": cname,
                        "params_key": pkey,
                        "mode": mode,
                        "wall_ms": s.wall_ms,
                        "work": s.work,
                        "us_per_work": us_per_work,
                        "outcome": s.outcome,
                    }
                ),
                files=files,
            ),
            db,
        )
        leads_emitted += 1

    db.commit()
    return {
        "commit_sha": commit,
        "recorded": recorded,
        "leads_emitted": leads_emitted,
        "suppressed_expected_slow": suppressed,
        "regressions": regressions,
    }


@app.get("/api/bench/runs", response_model=list[BenchRunOut])
def list_bench_runs(
    commit_sha: str | None = None,
    suite: str | None = None,
    mode: str | None = None,
    outcome: str | None = None,
    sort: str = Query(default="wall_ms", pattern="^(wall_ms|work|us_per_work|ms_per_face)$"),
    limit: int = Query(default=100, ge=1, le=5000),
    db: Session = Depends(get_db),
):
    stmt = select(BenchRun)
    if commit_sha:
        stmt = stmt.where(BenchRun.commit_sha == commit_sha)
    else:
        latest = db.scalar(select(BenchRun.commit_sha).order_by(BenchRun.created_at.desc(), BenchRun.id.desc()).limit(1))
        if latest is not None:
            stmt = stmt.where(BenchRun.commit_sha == latest)
    if suite:
        stmt = stmt.where(BenchRun.suite == suite)
    if mode:
        stmt = stmt.where(BenchRun.mode == mode)
    if outcome:
        stmt = stmt.where(BenchRun.outcome == outcome)
    col = {
        "wall_ms": BenchRun.wall_ms,
        "work": BenchRun.work,
        "us_per_work": BenchRun.us_per_work,
        "ms_per_face": BenchRun.ms_per_face,
    }[sort]
    rows = db.scalars(stmt.order_by(col.desc(), BenchRun.id.desc()).limit(limit)).all()
    return [_to_bench_out(r) for r in rows]


@app.get("/api/bench/regressions")
def bench_regressions(
    commit_sha: str | None = None,
    base_commit: str | None = None,
    min_wall_ratio: float = 1.25,
    min_work_ratio: float = 1.05,
    db: Session = Depends(get_db),
):
    commits = list(
        db.scalars(
            select(BenchRun.commit_sha)
            .group_by(BenchRun.commit_sha)
            .order_by(func.max(BenchRun.created_at).desc(), func.max(BenchRun.id).desc())
            .limit(10)
        ).all()
    )
    if not commits:
        return {"commit_sha": "", "base_commit": "", "regressions": [], "improvements": []}
    cur = commit_sha or commits[0]
    base = base_commit or next((c for c in commits if c != cur), "")
    if not base:
        return {"commit_sha": cur, "base_commit": "", "regressions": [], "improvements": []}

    cur_rows = db.scalars(select(BenchRun).where(BenchRun.commit_sha == cur)).all()
    base_map = {
        (r.case_name, r.params_key, r.mode): r
        for r in db.scalars(select(BenchRun).where(BenchRun.commit_sha == base)).all()
    }
    regs = []
    imps = []
    for r in cur_rows:
        b = base_map.get((r.case_name, r.params_key, r.mode))
        if not b:
            continue
        w_ratio = (r.work / b.work) if b.work > 0 else 1.0
        t_ratio = (r.wall_ms / b.wall_ms) if b.wall_ms > 0 else 1.0
        item = {
            "case_name": r.case_name,
            "params_key": r.params_key,
            "mode": r.mode,
            "base_wall_ms": b.wall_ms,
            "wall_ms": r.wall_ms,
            "wall_ratio": round(t_ratio, 3),
            "base_work": b.work,
            "work": r.work,
            "work_ratio": round(w_ratio, 3),
            "outcome": r.outcome,
            "base_outcome": b.outcome,
        }
        if (
            (r.work >= 10_000 and w_ratio >= min_work_ratio)
            or (r.wall_ms >= 100.0 and (r.wall_ms - b.wall_ms) >= 50.0 and t_ratio >= min_wall_ratio)
            or (r.outcome == "timeout" and b.outcome != "timeout")
        ):
            regs.append(item)
        elif (b.work >= 10_000 and w_ratio <= 1.0 / min_work_ratio) or (
            b.wall_ms >= 100.0 and (b.wall_ms - r.wall_ms) >= 50.0 and t_ratio <= 1.0 / min_wall_ratio
        ):
            imps.append(item)
    regs.sort(key=lambda x: -(x["work_ratio"] * 10 + x["wall_ratio"]))
    imps.sort(key=lambda x: x["work_ratio"] * 10 + x["wall_ratio"])
    return {"commit_sha": cur, "base_commit": base, "regressions": regs, "improvements": imps}


# The routes for working on findings. They use the helpers above, hence the import at the end.
from .workflow import claim_is_live, router as _workflow  # noqa: E402

app.include_router(_workflow)

from .graph import router as _graph  # noqa: E402

app.include_router(_graph)

from .code import prepare_soon as prepare_code_search, router as _code, stop_broken_loads  # noqa: E402

app.include_router(_code)
