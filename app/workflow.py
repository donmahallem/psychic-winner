"""Routes for working on findings: PR links and their sync, claims, notes, landing, attention."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session, selectinload

from . import main as core
from .db import get_db
from .freshness import record
from .importer import export_finding_md
from .kept import kept
from .links import drop_link, has_landed, pull, set_link
from .models import Finding, FindingEvent, FindingFile, FindingPr, PullRequest, PullRequestFile
from .schemas import AttentionCount, FindingDetail, PrRole

router = APIRouter()
CLAIM_HOURS = 8
OPEN_STATES = ("OPEN", "DRAFT")


def now() -> datetime:
    """UTC without a zone, as both databases give it back."""
    return datetime.now(UTC).replace(tzinfo=None)


def claim_is_live(f: Finding) -> bool:
    return bool(f.claimed_by and f.claimed_at and f.claimed_at > now() - timedelta(hours=CLAIM_HOURS))


def _finding(db: Session, ref: str) -> Finding:
    f = db.get(Finding, core._resolve_finding_id(db, ref))
    if f is None:
        raise HTTPException(404, f"Finding '{ref}' not found")
    return f


# ─────────────────────────── PR links ───────────────────────────


class LinkIn(BaseModel):
    pr_number: int = Field(gt=0)
    role: PrRole = "fixes"
    note: str | None = None


@router.post("/api/findings/{ref}/prs", response_model=FindingDetail)
def link_pr(ref: str, body: LinkIn, db: Session = Depends(get_db)):
    f = _finding(db, ref)
    if set_link(db, f, body.pr_number, body.role, body.note):
        f.revision += 1
        f.events.append(FindingEvent(event_type="pr", summary=f"PR #{body.pr_number}: {body.role}"))
    db.commit()
    return core.get_finding(str(f.id), db)


@router.delete("/api/findings/{ref}/prs/{number}", response_model=FindingDetail)
def unlink_pr(ref: str, number: int, db: Session = Depends(get_db)):
    f = _finding(db, ref)
    if not drop_link(f, number):
        raise HTTPException(404, f"PR #{number} is not linked to #{f.id}")
    f.revision += 1
    f.events.append(FindingEvent(event_type="pr", summary=f"PR #{number} removed"))
    db.commit()
    return core.get_finding(str(f.id), db)


# ─────────────────────────── what GitHub says ───────────────────────────


class PullIn(BaseModel):
    number: int = Field(gt=0)
    title: str = ""
    author: str = ""
    state: str
    ci: str = ""
    unresolved: int = 0
    maintainer_note: str = ""
    maintainer_at: datetime | None = None
    landed_commit: str = ""
    # None: not asked for, keep what is stored
    files: list[str] | None = None


def _pull_out(pr: PullRequest) -> dict:
    return {
        "number": pr.number,
        "title": pr.title,
        "author": pr.author,
        "state": pr.state,
        "ci": pr.ci,
        "unresolved": pr.unresolved,
        "maintainer_note": pr.maintainer_note,
        "maintainer_at": pr.maintainer_at,
        "landed_commit": pr.landed_commit,
        "changed_files": pr.changed_files,
        "synced_at": pr.synced_at,
    }


def _state_rank(pr: PullRequest) -> int | None:
    """Open, draft, closed, then what is on `main`; None as long as nothing is known."""
    if has_landed(pr):
        return 3
    return {"OPEN": 0, "DRAFT": 1}.get(pr.state, 2) if pr.state else None


# What the PRs can be ordered by: the value, and the direction it has unless one is asked for
PULL_SORTS = {
    "number": (lambda p: p.number, "desc"),
    "title": (lambda p: p.title.lower(), "asc"),
    "author": (lambda p: p.author.lower(), "asc"),
    "state": (_state_rank, "asc"),
    "wrote": (lambda p: p.maintainer_at, "desc"),
    "synced": (lambda p: p.synced_at, "desc"),
}


@router.get("/api/pulls")
def list_pulls(
    response: Response,
    state: str | None = None,
    linked: bool = False,
    q: str | None = None,
    sort: str = Query(default="number", pattern="^(number|title|author|state|wrote|synced)$"),
    dir: str | None = Query(default=None, pattern="^(asc|desc)$"),
    limit: int | None = Query(default=None, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """The PRs, the newest first; all of them unless a `limit` is given. `state` takes `open`
    (also drafts), `landed`, `unsynced` (never read from GitHub, so only the number is known), and
    the states of GitHub, several with commas. With `linked`, only the PRs of findings, each with
    whether an unfinished finding needs it. The header `X-Total-Count` says how many pass the
    filters in all.

    `sort` is `number`, `title`, `author`, `state` (open, draft, closed, landed), `wrote` (when a
    maintainer last commented) or `synced` (when it was last read from GitHub). `dir` is `asc` or
    `desc`; without it, `title`, `author` and `state` go up, and the others start with the newest.
    PRs without the value come last in both directions, and equal ones have the newest first."""
    links: dict[int, list[dict]] = {}
    for number, fid, role, status in db.execute(
        select(FindingPr.pr_number, FindingPr.finding_id, FindingPr.role, Finding.status).join(
            Finding, Finding.id == FindingPr.finding_id
        )
    ):
        links.setdefault(number, []).append({"id": fid, "role": role, "status": status})
    stmt = select(PullRequest).order_by(PullRequest.number.desc())
    states = {x.lower() for x in core._csv(state)}
    if states:
        any_of = [PullRequest.state.in_({x.upper() for x in states - {"open", "landed", "unsynced"}})]
        if "open" in states:
            any_of.append(PullRequest.state.in_(OPEN_STATES))
        if "landed" in states:
            any_of.append(or_(PullRequest.state == "MERGED", PullRequest.landed_commit != ""))
        if "unsynced" in states:
            any_of.append(PullRequest.synced_at.is_(None))
        stmt = stmt.where(or_(*any_of))
    if q:
        like = f"%{q}%"
        any_of = [PullRequest.title.ilike(like), PullRequest.author.ilike(like)]
        if q.lstrip("#").isdigit():
            any_of.append(PullRequest.number == int(q.lstrip("#")))
        stmt = stmt.where(or_(*any_of))
    rows = [p for p in db.scalars(stmt) if not linked or p.number in links]
    key, usual = PULL_SORTS[sort]
    known = [p for p in rows if key(p) not in (None, "")]
    without = [p for p in rows if key(p) in (None, "")]
    rows = sorted(known, key=key, reverse=(dir or usual) == "desc") + without
    response.headers["X-Total-Count"] = str(len(rows))
    rows = rows[offset : offset + limit] if limit else rows[offset:]
    return [{**_pull_out(p), "findings": links.get(p.number, [])} for p in rows]


@router.post("/api/pulls/sync")
def sync_pulls(body: list[PullIn], db: Session = Depends(get_db)):
    """Store what the CLI read from GitHub. Never changes the status of a finding."""
    news = []
    for item in body:
        pr = pull(db, item.number)
        first = pr.synced_at is None
        at = item.maintainer_at
        if at is not None and at.tzinfo is not None:
            at = at.astimezone(UTC).replace(tzinfo=None)
        new = {
            "state": item.state[:24],
            "ci": item.ci[:24],
            "unresolved": item.unresolved,
            "maintainer_at": at,
            # A commit once found on `main` stays there.
            "landed_commit": item.landed_commit[:64] or pr.landed_commit,
        }
        changed = [k for k, v in new.items() if getattr(pr, k) != v]
        # CI that merely starts again is nothing to look at.
        if first or [k for k in changed if k != "ci"] or ("ci" in changed and item.ci == "fail"):
            pr.news_at = now()
            if not first:
                news.append({"number": pr.number, "changed": changed})
        for k, v in new.items():
            setattr(pr, k, v)
        pr.title, pr.author = item.title[:255], item.author[:64]
        pr.maintainer_note = item.maintainer_note
        pr.synced_at = now()
        if item.files is not None:
            pr.files.clear()
            db.flush()
            pr.files.extend(PullRequestFile(file_path=p[:255]) for p in sorted(set(item.files)))
            pr.changed_files = len(pr.files)
    db.commit()
    return {"synced": len(body), "news": news}


@router.get("/api/pulls/clashes")
def pull_clashes(path: list[str] = Query(), db: Session = Depends(get_db)):
    """Open PRs of anybody that change these files. A path that ends in `/` means the folder."""
    conds = [
        PullRequestFile.file_path.startswith(p, autoescape=True) if p.endswith("/") else PullRequestFile.file_path == p
        for p in (q.replace("\\", "/") for q in path)
    ]
    out: dict[int, dict] = {}
    for pr, file_path in db.execute(
        select(PullRequest, PullRequestFile.file_path)
        .join(PullRequestFile, PullRequestFile.pr_number == PullRequest.number)
        .where(PullRequest.state.in_(OPEN_STATES), or_(*conds))
        .order_by(PullRequest.number, PullRequestFile.file_path)
    ):
        out.setdefault(pr.number, {**_pull_out(pr), "files": []})["files"].append(file_path)
    return list(out.values())


@router.post("/api/pulls/{number}/seen")
def mark_seen(number: int, db: Session = Depends(get_db)):
    pr = db.get(PullRequest, number)
    if pr is None:
        raise HTTPException(404, f"PR #{number} is not known")
    pr.seen_at = now()
    db.commit()
    return {"number": number, "seen_at": pr.seen_at}


# ─────────────────────────── claims ───────────────────────────


class ClaimIn(BaseModel):
    by: str = Field(min_length=1, max_length=64)


@router.post("/api/findings/{ref}/claim", response_model=FindingDetail)
def claim(ref: str, body: ClaimIn, db: Session = Depends(get_db)):
    """Take a finding, or renew one's own claim. One statement, so two agents cannot both get it."""
    fid = core._resolve_finding_id(db, ref)
    got = db.execute(
        update(Finding)
        .where(
            Finding.id == fid,
            Finding.status.in_(core.ACTIVE_STATUSES),
            or_(
                Finding.claimed_by.in_(("", body.by)),
                Finding.claimed_at.is_(None),
                Finding.claimed_at < now() - timedelta(hours=CLAIM_HOURS),
            ),
        )
        # `updated_at` stays: a claim is not a change of the finding.
        .values(claimed_by=body.by, claimed_at=now(), updated_at=Finding.updated_at)
        .execution_options(synchronize_session=False)
    ).rowcount
    if not got:
        db.rollback()
        f = _finding(db, ref)
        if f.status not in core.ACTIVE_STATUSES:
            raise HTTPException(409, f"#{fid} is {f.status}")
        # MariaDB counts only rows that changed, and a renewal in the same second changes none.
        if f.claimed_by != body.by:
            raise HTTPException(409, f"#{fid} is claimed by {f.claimed_by} since {f.claimed_at:%Y-%m-%d %H:%M} UTC")
    db.add(FindingEvent(finding_id=fid, event_type="claim", summary="Claimed", author=body.by))
    db.commit()
    db.expire_all()
    return core.get_finding(str(fid), db)


@router.post("/api/findings/{ref}/release", response_model=FindingDetail)
def release(ref: str, body: ClaimIn, force: bool = False, db: Session = Depends(get_db)):
    f = _finding(db, ref)
    if f.claimed_by and f.claimed_by != body.by and claim_is_live(f) and not force:
        raise HTTPException(409, f"#{f.id} is claimed by {f.claimed_by}")
    if f.claimed_by:
        f.events.append(FindingEvent(event_type="claim", summary="Released", author=body.by))
    f.claimed_by, f.claimed_at = "", None
    db.commit()
    return core.get_finding(str(f.id), db)


# ─────────────────────────── notes, landing, checking ───────────────────────────


class NoteIn(BaseModel):
    text: str = Field(min_length=1)
    author: str = ""


@router.post("/api/findings/{ref}/notes", response_model=FindingDetail)
def add_note(ref: str, body: NoteIn, db: Session = Depends(get_db)):
    f = _finding(db, ref)
    first = body.text.strip().splitlines()[0]
    f.events.append(
        FindingEvent(event_type="note", summary=first[:255], detail=body.text.strip(), author=body.author[:64])
    )
    db.commit()
    return core.get_finding(str(f.id), db)


class LandIn(BaseModel):
    commit: str = Field(pattern=r"^[0-9a-f]{7,40}$")
    remaining: str = ""


@router.post("/api/findings/{ref}/land", response_model=FindingDetail)
def land(ref: str, body: LandIn, db: Session = Depends(get_db)):
    """The fix is on `main`: done, or partial if something is left. The CLI checks the commit."""
    f = _finding(db, ref)
    f.landed_commit = body.commit
    f.remaining = body.remaining.strip()
    f.status = "partial" if f.remaining else "done"
    f.claimed_by, f.claimed_at = "", None
    f.revision += 1
    f.events.append(
        FindingEvent(event_type="landed", summary=f"On main as {body.commit[:10]}, {f.status}", detail=f.remaining)
    )
    db.commit()
    return core.get_finding(str(f.id), db)


@router.post("/api/findings/{ref}/verify", response_model=FindingDetail)
def verify(ref: str, db: Session = Depends(get_db)):
    """Somebody checked the finding against the current code."""
    f = _finding(db, ref)
    head = core.read_repo_head(core.REPO_DIR, fresh=True)
    if not head:
        raise HTTPException(409, "No repository to check against (REPO_DIR)")
    n = record(f, core.REPO_DIR, head)
    f.events.append(FindingEvent(event_type="verified", summary=f"Checked against {head} ({n} locations)"))
    db.commit()
    return core.get_finding(str(f.id), db)


class HashIn(BaseModel):
    file_id: int
    blob: str = Field(pattern=r"^[0-9a-f]{40}$")


@router.get("/api/files/unverified")
def unverified_files(db: Session = Depends(get_db)):
    """Locations without a recorded file id, with the commit their finding was checked at."""
    rows = db.execute(
        select(FindingFile.id, FindingFile.file_path, Finding.last_verified_commit, Finding.baseline_commit)
        .join(Finding, Finding.id == FindingFile.finding_id)
        .where(FindingFile.verified_hash == "")
    )
    return [{"file_id": i, "file_path": p, "commit": v or b} for i, p, v, b in rows if v or b]


@router.post("/api/files/hashes")
def set_hashes(body: list[HashIn], db: Session = Depends(get_db)):
    """Fill in ids of older commits, which only a full clone has. Never replaces a recorded one."""
    n = 0
    for h in body:
        n += db.execute(
            update(FindingFile)
            .where(FindingFile.id == h.file_id, FindingFile.verified_hash == "")
            .values(verified_hash=h.blob)
            .execution_options(synchronize_session=False)
        ).rowcount
    db.commit()
    return {"recorded": n}


# ─────────────────────────── what needs somebody ───────────────────────────


def _is_seen(pr: PullRequest) -> bool:
    """Whether somebody marked it as seen, and nothing changed there since."""
    return bool(pr.seen_at and pr.news_at and pr.seen_at >= pr.news_at)


@router.get("/api/attention")
def attention(include_seen: bool = False, db: Session = Depends(get_db)):
    """Things to act on, most urgent first. News of a PR goes away with `POST /api/pulls/N/seen`,
    and comes back when something changes there.

    `what` says it to a person, `kind` is a fixed word for the same:

    - `ci`: CI of its PR failed
    - `review`: its PR has open review threads
    - `landed`: its fix is on main, and the finding is still open
    - `closed`: its PR was closed without landing
    - `maintainer_wrote`: a maintainer wrote in its PR
    - `can_start`: the PR it waited for has landed
    - `waits_for_closed`: the PR it waits for was closed without landing
    - `no_pr`: it is in review, but no PR that fixes it is linked
    - `claim_ran_out`: somebody claimed it, and the claim ran out

    With `include_seen` the news marked as seen are there too, and each row has `seen_at`: when its
    PR was marked as seen (UTC), or null if it was not, or if something changed there since. So a
    row with a `seen_at` is one that is left out without `include_seen`."""
    return _things_to_do(db, include_seen)


@router.get("/api/attention/count", response_model=AttentionCount)
def attention_count(db: Session = Depends(get_db)):
    """How many things there are to do, for a number beside a tab: the rows that `/api/attention`
    lists without `include_seen`, where a pull request that concerns several findings in the same
    way is one thing and not one for each finding. It is kept until something is written, so asking
    often costs nothing. A claim that runs out by the clock is counted a minute later at most."""
    return {"count": kept(db, "attention_count", lambda db: things_counted(_things_to_do(db)))}


def things_counted(rows: list[dict]) -> int:
    """One for each pull request and what is to be done with it, one for each finding without one.
    The page of the web app groups its rows by the same rule."""
    return len({(r["pr_number"] if r["pr_number"] is not None else f"F{r['finding_id']}", r["what"]) for r in rows})


def _things_to_do(db: Session, include_seen: bool = False) -> list[dict]:
    out: list[dict] = []

    def add(rank: int, kind: str, f: Finding, what: str, pr: PullRequest | None = None, detail: str = ""):
        out.append(
            {
                "rank": rank,
                "what": what,
                "detail": detail,
                "finding_id": f.id,
                "legacy_id": f.legacy_id,
                "title": f.title,
                "status": f.status,
                "pr_number": pr.number if pr else None,
                "kind": kind,
            }
        )
        if include_seen:
            out[-1]["seen_at"] = pr.seen_at if pr and _is_seen(pr) else None

    rows = db.scalars(
        select(Finding)
        .where(Finding.status.in_(core.ACTIVE_STATUSES))
        .options(*core.WITHOUT_WRITE_UP, selectinload(Finding.pr_links).selectinload(FindingPr.pull))
    ).all()
    for f in rows:
        fixes = [ln.pull for ln in f.pr_links if ln.role == "fixes"]
        if f.status == "in_review" and not fixes:
            add(3, "no_pr", f, "in review, but no PR that fixes it is linked")
        if f.claimed_by and not claim_is_live(f):
            add(4, "claim_ran_out", f, f"the claim of {f.claimed_by} ran out")
        # Every fix of a finding in review has landed: check whether it covers the whole finding.
        # A partial one says already what is left.
        for ln in f.pr_links:
            pr = ln.pull
            if (_is_seen(pr) and not include_seen) or not pr.synced_at or ln.role == "related":
                continue
            if ln.role == "waits_for":
                if has_landed(pr):
                    add(2, "can_start", f, "the PR it waited for has landed, so it can start", pr, pr.landed_commit)
                elif pr.state == "CLOSED":
                    add(2, "waits_for_closed", f, "the PR it waits for was closed, and no commit of it was found on main", pr, pr.maintainer_note)
                continue
            if has_landed(pr):
                if f.status != "partial":
                    add(1, "landed", f, "its fix is on main: check that it covers everything, then `land` it", pr, pr.landed_commit)
                continue
            if pr.state == "CLOSED":
                add(1, "closed", f, "its PR was closed, and no commit of it was found on main", pr, pr.maintainer_note)
                continue
            if pr.ci == "fail":
                add(0, "ci", f, "CI failed", pr)
            if pr.unresolved:
                add(1, "review", f, f"{pr.unresolved} open review thread(s)", pr)
            if pr.maintainer_note and (not pr.seen_at or (pr.maintainer_at and pr.maintainer_at > pr.seen_at)):
                add(2, "maintainer_wrote", f, "a maintainer wrote", pr, pr.maintainer_note)
    out.sort(key=lambda x: (x["rank"], x["finding_id"], x["pr_number"] or 0))
    return out


# ─────────────────────────── taking everything out ───────────────────────────


@router.get("/api/backup")
def backup():
    from .backup import dump

    return dump(core.engine)


@router.get("/api/export/md")
def export_all(db: Session = Depends(get_db)):
    """Every finding as markdown, by file name."""
    rows = db.scalars(select(Finding).order_by(Finding.id)).all()
    return {_file_name(f): export_finding_md(f) for f in rows}


def _file_name(f: Finding) -> str:
    if f.source_md_file:
        stem = Path(f.source_md_file).name.removesuffix(".md")
        for m in (".done", ".partial", ".wontfix"):
            stem = stem.removesuffix(m)
    else:
        words = "".join(c if c.isalnum() else "-" for c in f.title.lower())
        stem = f"finding-{f.id:04d}-" + "-".join(w for w in words.split("-") if w)[:60].strip("-")
    marker = f".{f.status}" if f.status in ("done", "partial", "wontfix") else ""
    return f"{stem}{marker}.md"
