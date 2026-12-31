"""Pydantic v2 request and response schemas for Leads and Findings."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

FindingStatus = Literal["open", "in_review", "partial", "blocked", "done", "wontfix"]
LeadStatus = Literal["new", "promoted", "folded", "dismissed"]
SeverityType = Literal["critical", "high", "medium", "low", "info"]
PrRole = Literal["fixes", "waits_for", "related"]
RelationKind = Literal[
    "depends_on", "found_during", "overlaps", "folded_into", "supersedes", "related"
]


class FileLocationIn(BaseModel):
    file_path: str
    crate_name: str = ""
    start_line: int | None = None
    end_line: int | None = None
    symbol: str = ""
    note: str = ""


class FileLocationOut(FileLocationIn):
    id: int
    changed: bool = False


class FindingFileOut(FileLocationOut):
    # `changed` or `fresh` since the finding was last checked against the code; `unknown` if there
    # is nothing to compare: no file id was recorded for it, or there is no repository
    freshness: Literal["fresh", "changed", "unknown"] = "unknown"


class PrOut(BaseModel):
    number: int
    role: str
    note: str = ""
    title: str = ""
    state: str = ""
    ci: str = ""
    unresolved: int = 0
    landed_commit: str = ""
    landed: bool = False
    url: str


class RelationIn(BaseModel):
    from_id: int
    to_id: int
    kind: RelationKind
    reason: str = ""


class RelationOut(BaseModel):
    id: int
    from_id: int
    to_id: int
    kind: str
    reason: str
    other_id: int
    other_title: str
    other_status: str
    direction: Literal["outgoing", "incoming"]


class EventOut(BaseModel):
    id: int
    event_type: str
    summary: str
    author: str = ""
    detail: str = ""
    created_at: datetime


class HeatBreakdown(BaseModel):
    score: float
    impact: int
    confidence: int
    effort: int
    conflict_risk: int
    maintainer_signal: int
    unblocks_count: int
    blocked: bool
    overlaps_in_review: bool
    clashes_with_open_pr: bool = False


class RankGiven(BaseModel):
    """Which values of the heat somebody gave. The others the tracker derives: the impact from the
    severity, the rest from a fixed usual value."""

    impact: bool
    confidence: bool
    effort: bool
    conflict_risk: bool
    maintainer_signal: bool


class AttentionCount(BaseModel):
    count: int


class RankUpdate(BaseModel):
    impact: int | None = Field(default=None, ge=1, le=5)
    confidence: int | None = Field(default=None, ge=1, le=5)
    effort: int | None = Field(default=None, ge=1, le=5)
    conflict_risk: int | None = Field(default=None, ge=1, le=5)
    maintainer_signal: int | None = Field(default=None, ge=0, le=5)
    reason: str = ""


class FindingCreate(BaseModel):
    legacy_id: str | None = None
    title: str
    status: FindingStatus = "open"
    severity: SeverityType = "medium"
    tags: list[str] = Field(default_factory=list)
    advice: str = ""
    baseline_commit: str = ""
    last_verified_commit: str = ""
    source: str = "manual"
    upstream_crate: str = ""
    # Short for one entry in `prs` with the role `fixes`
    pr_number: int | None = None
    prs: dict[int, PrRole] = Field(default_factory=dict)
    issue_number: int | None = None
    status_reason: str = ""
    remaining: str = ""
    landed_commit: str = ""
    problem: str = ""
    cause: str = ""
    plan: str = ""
    verification: str = ""
    scope_notes: str = ""
    extra_md: str = ""
    notes_md: str = ""
    impact: int | None = Field(default=None, ge=1, le=5)
    confidence: int | None = Field(default=None, ge=1, le=5)
    effort: int | None = Field(default=None, ge=1, le=5)
    conflict_risk: int | None = Field(default=None, ge=1, le=5)
    maintainer_signal: int | None = Field(default=None, ge=0, le=5)
    parent_id: int | None = None
    crates: list[str] = Field(default_factory=list)
    files: list[FileLocationIn] = Field(default_factory=list)


class FindingUpdate(BaseModel):
    title: str | None = None
    status: FindingStatus | None = None
    severity: SeverityType | None = None
    tags: list[str] | None = None
    advice: str | None = None
    baseline_commit: str | None = None
    last_verified_commit: str | None = None
    source: str | None = None
    upstream_crate: str | None = None
    # Links this PR with the role `fixes`; null takes the main PR away
    pr_number: int | None = None
    issue_number: int | None = None
    status_reason: str | None = None
    remaining: str | None = None
    landed_commit: str | None = None
    # The revision the editor started from. A newer one is then not overwritten (409).
    expected_revision: int | None = None
    problem: str | None = None
    cause: str | None = None
    plan: str | None = None
    verification: str | None = None
    scope_notes: str | None = None
    extra_md: str | None = None
    impact: int | None = Field(default=None, ge=1, le=5)
    confidence: int | None = Field(default=None, ge=1, le=5)
    effort: int | None = Field(default=None, ge=1, le=5)
    conflict_risk: int | None = Field(default=None, ge=1, le=5)
    maintainer_signal: int | None = Field(default=None, ge=0, le=5)
    parent_id: int | None = None
    crates: list[str] | None = None


class FindingSummary(BaseModel):
    id: int
    legacy_id: str | None = None
    title: str
    status: str
    severity: str
    tags: list[str]
    advice: str
    baseline_commit: str
    last_verified_commit: str = ""
    source: str
    upstream_crate: str
    pr_number: int | None
    pr_url: str
    pr_state: str
    pr_ci: str
    pr_note: str
    prs: list[PrOut] = Field(default_factory=list)
    issue_number: int | None
    status_reason: str = ""
    remaining: str = ""
    landed_commit: str = ""
    claimed_by: str = ""
    claimed_at: datetime | None = None
    revision: int = 1
    # fresh, changed or unknown: whether its files changed since it was last checked
    freshness: str = "unknown"
    changed_files: list[str] = Field(default_factory=list)
    crates: list[str]
    file_count: int
    parent_id: int | None = None
    child_count: int = 0
    blocked_by: list[int]
    # PRs it waits for that have not landed, and open PRs that change its files
    waits_for_prs: list[int] = Field(default_factory=list)
    clashing_prs: list[int] = Field(default_factory=list)
    heat_score: float
    heat: HeatBreakdown
    updated_at: datetime


class ChildSummary(BaseModel):
    id: int
    legacy_id: str | None = None
    title: str
    status: str
    severity: str
    tags: list[str]
    heat_score: float
    pr_number: int | None = None


class OverlapHit(BaseModel):
    other_id: int
    other_title: str
    other_status: str
    file_path: str
    line_overlap: bool
    my_lines: str
    other_lines: str


class LeadOut(BaseModel):
    id: int
    fingerprint: str | None = None
    source: str
    status: str
    title: str
    summary: str
    suggested_tags: list[str]
    severity: str
    baseline_commit: str = ""
    metrics_json: str
    status_reason: str = ""
    promoted_finding_id: int | None = None
    files: list[FileLocationOut]
    created_at: datetime
    updated_at: datetime


class LeadCreate(BaseModel):
    title: str
    summary: str = ""
    source: str = "manual"
    severity: SeverityType = "medium"
    baseline_commit: str = ""
    suggested_tags: list[str] = Field(default_factory=list)
    fingerprint: str | None = None
    metrics_json: str = ""
    files: list[FileLocationIn] = Field(default_factory=list)


class PromoteLeadRequest(BaseModel):
    title: str | None = None
    tags: list[str] | None = None
    severity: SeverityType | None = None
    parent_id: int | None = None
    problem: str = ""
    cause: str = ""
    plan: str = ""
    verification: str = ""
    scope_notes: str = ""


class DismissRequest(BaseModel):
    reason: str = ""


class BundleRequest(BaseModel):
    child_ids: list[int]
    merge_files: bool = True


class IngestLeadsRequest(BaseModel):
    tools: list[Literal["crap", "rca", "jscpd"]] = Field(
        default_factory=lambda: ["crap", "rca", "jscpd"]
    )
    min_crap: float = 30.0
    max_coverage: float = Field(default=100.0, ge=0, le=100)
    min_cognitive: float = 25.0
    min_lines: int = 20
    # Copies by meaning below this are mostly chance. Copies by text count as 1.
    min_similarity: float = Field(default=0.9, ge=0, le=1)
    limit_per_tool: int = Field(default=30, ge=1, le=50000)
    baseline_commit: str = ""


class TestBaselineIn(BaseModel):
    crate_name: str = ""
    test_name: str
    profile: str = "llvm-cov"
    verdict: Literal["expected_slow", "investigate", "flaky"] = "expected_slow"
    expected_max_seconds: float = Field(default=90.0, gt=0)
    last_observed_seconds: float | None = None
    last_seen_commit: str = ""
    reason: str = ""


class TestBaselineOut(TestBaselineIn):
    id: int
    updated_at: datetime


class ObserveSlowTestIn(BaseModel):
    crate_name: str = ""
    test_name: str
    seconds: float = Field(gt=0)
    profile: str = "llvm-cov"
    baseline_commit: str = ""
    log_name: str = ""
    file: FileLocationIn | None = None


class ExpectSlowRequest(BaseModel):
    max_seconds: float | None = Field(default=None, gt=0)
    reason: str = ""


class BenchSampleIn(BaseModel):
    case_name: str
    params_key: str = "default"
    mode: str = "sample"
    outcome: str = "clean"
    wall_ms: float = Field(ge=0.0)
    work: int = Field(default=0, ge=0)
    faces: int | None = None
    edges: int | None = None
    script_path: str = ""
    detail: dict = Field(default_factory=dict)


class BenchIngestRequest(BaseModel):
    commit_sha: str = ""
    suite: str = "gates"
    samples: list[BenchSampleIn]
    emit_leads: bool = True
    slow_ms_threshold: float = Field(default=1000.0, gt=0)
    slow_work_threshold: int = Field(default=500_000, gt=0)
    regression_wall_ratio: float = Field(default=1.25, gt=1.0)
    regression_work_ratio: float = Field(default=1.05, gt=1.0)


class BenchRunOut(BaseModel):
    id: int
    case_name: str
    params_key: str
    mode: str
    suite: str
    commit_sha: str
    outcome: str
    wall_ms: float
    work: int
    faces: int | None = None
    edges: int | None = None
    us_per_work: float | None = None
    ms_per_face: float | None = None
    created_at: datetime


class FindingDetail(FindingSummary):
    problem: str
    cause: str
    plan: str
    verification: str
    scope_notes: str
    extra_md: str = ""
    notes_md: str
    source_md_file: str
    created_at: datetime
    children: list[ChildSummary] = Field(default_factory=list)
    source_leads: list[LeadOut] = Field(default_factory=list)
    files: list[FindingFileOut]
    relations: list[RelationOut]
    overlaps: list[OverlapHit]
    events: list[EventOut]
    rank_given: RankGiven
