"""The PRs of a finding, and what they mean for it."""

from sqlalchemy.orm import Session

from .models import Finding, FindingPr, PullRequest

PR_URL = "https://github.com/tangency-labs/scx/pull/{}"


def pull(db: Session, number: int) -> PullRequest:
    pr = db.get(PullRequest, number)
    if pr is None:
        pr = PullRequest(number=number)
        db.add(pr)
        db.flush()
    return pr


def has_landed(pr: PullRequest) -> bool:
    """The maintainers put commits on `main` themselves and close the PR, so closed is not enough."""
    return pr.state == "MERGED" or bool(pr.landed_commit)


def main_link(f: Finding) -> FindingPr | None:
    """The PR to show first: a fix that is still open, then the newest fix, then any other."""
    if not f.pr_links:
        return None
    return max(
        f.pr_links,
        key=lambda ln: (ln.role == "fixes", ln.pull.state in ("OPEN", "DRAFT"), ln.role == "waits_for", ln.pr_number),
    )


def _mirror(f: Finding) -> None:
    main = main_link(f)
    f.pr_number = main.pr_number if main else None
    f.pr_url = PR_URL.format(main.pr_number) if main else ""


def set_link(db: Session, f: Finding, number: int, role: str, note: str | None = None) -> bool:
    """Add a PR to a finding or change its role. Returns whether anything changed."""
    pr = pull(db, number)
    link = next((ln for ln in f.pr_links if ln.pr_number == number), None)
    if link is None:
        f.pr_links.append(FindingPr(pr_number=number, pull=pr, role=role, note=(note or "")[:255]))
        changed = True
    else:
        changed = link.role != role or (note is not None and link.note != note[:255])
        link.role = role
        if note is not None:
            link.note = note[:255]
    _mirror(f)
    return changed


def drop_link(f: Finding, number: int) -> bool:
    link = next((ln for ln in f.pr_links if ln.pr_number == number), None)
    if link is None:
        return False
    f.pr_links.remove(link)
    _mirror(f)
    return True
