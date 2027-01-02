"""Portable SQLAlchemy 2.0 ORM models (MariaDB 11 & SQLite compatible).

Clean separation:
- `Lead` (consecutive integer IDs 1, 2, ...): unconfirmed scanner signals or quick notes,
  deduplicated by `fingerprint`, promotable to a `Finding` or foldable into an existing one.
- `Finding` (consecutive integer IDs 1, 2, ...): confirmed issues with flexible `tags`
  (`bug`, `clone`, `perf`, `debt`, `feat`, ...), PR-style structured fields (`problem`,
  `cause`, `plan`, `verification`, `scope_notes`), Heat Index attributes, and `parent_id`
  PR Bundle trees.
"""

from datetime import UTC, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Double,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.mysql import MEDIUMTEXT
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class Finding(Base):
    __tablename__ = "findings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    legacy_id: Mapped[str | None] = mapped_column(String(32), unique=True, nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(24), default="open", index=True)
    severity: Mapped[str] = mapped_column(String(24), default="medium", index=True)
    advice: Mapped[str] = mapped_column(String(255), default="")
    baseline_commit: Mapped[str] = mapped_column(String(64), default="")
    last_verified_commit: Mapped[str] = mapped_column(String(64), default="")
    source: Mapped[str] = mapped_column(String(128), default="manual", index=True)
    upstream_crate: Mapped[str] = mapped_column(String(64), default="")

    # Why it is blocked, done or will not be fixed; what is left of a partly fixed one
    status_reason: Mapped[str] = mapped_column(Text, default="")
    remaining: Mapped[str] = mapped_column(Text, default="")
    landed_commit: Mapped[str] = mapped_column(String(64), default="")

    # Who works on it. A claim runs out by itself (see `workflow.py`).
    claimed_by: Mapped[str] = mapped_column(String(64), default="")
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    # Counts the changes to the content, so that two editors notice each other
    revision: Mapped[int] = mapped_column(Integer, default=1)
    # The markdown it was imported from, and the revision that import made
    md_hash: Mapped[str] = mapped_column(String(64), default="")
    md_revision: Mapped[int] = mapped_column(Integer, default=0)

    # The main PR, kept in step with `pr_links`. The other `pr_*` columns are no longer used;
    # they stay so that an older image can still open the database.
    pr_number: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    pr_url: Mapped[str] = mapped_column(String(255), default="")
    pr_state: Mapped[str] = mapped_column(String(24), default="")
    pr_ci: Mapped[str] = mapped_column(String(24), default="")
    pr_note: Mapped[str] = mapped_column(String(255), default="")
    issue_number: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # Structured PR-aligned documentation sections
    problem: Mapped[str] = mapped_column(Text, default="")
    cause: Mapped[str] = mapped_column(Text, default="")
    plan: Mapped[str] = mapped_column(Text, default="")
    verification: Mapped[str] = mapped_column(Text, default="")
    scope_notes: Mapped[str] = mapped_column(Text, default="")
    # Every other section, as markdown (evidence, exact locations, verdicts, ...)
    extra_md: Mapped[str] = mapped_column(Text, default="")
    # The original markdown file, never changed by an edit
    notes_md: Mapped[str] = mapped_column(Text, default="")

    # Heat Index tunable attributes
    impact: Mapped[int | None] = mapped_column(Integer, nullable=True)
    confidence: Mapped[int | None] = mapped_column(Integer, nullable=True)
    effort: Mapped[int | None] = mapped_column(Integer, nullable=True)
    conflict_risk: Mapped[int | None] = mapped_column(Integer, nullable=True)
    maintainer_signal: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # PR Bundle hierarchy (parent -> sub-findings)
    parent_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="SET NULL"), nullable=True, index=True
    )
    source_md_file: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    tags: Mapped[list["FindingTag"]] = relationship(
        back_populates="finding", cascade="all, delete-orphan"
    )
    crates: Mapped[list["FindingCrate"]] = relationship(
        back_populates="finding", cascade="all, delete-orphan"
    )
    files: Mapped[list["FindingFile"]] = relationship(
        back_populates="finding", cascade="all, delete-orphan"
    )
    pr_links: Mapped[list["FindingPr"]] = relationship(
        back_populates="finding", cascade="all, delete-orphan", order_by="FindingPr.pr_number"
    )
    outgoing_relations: Mapped[list["FindingRelation"]] = relationship(
        foreign_keys="FindingRelation.from_id",
        back_populates="from_finding",
        cascade="all, delete-orphan",
    )
    incoming_relations: Mapped[list["FindingRelation"]] = relationship(
        foreign_keys="FindingRelation.to_id",
        back_populates="to_finding",
        cascade="all, delete-orphan",
    )
    events: Mapped[list["FindingEvent"]] = relationship(
        back_populates="finding",
        cascade="all, delete-orphan",
        order_by="FindingEvent.created_at.desc()",
    )
    children: Mapped[list["Finding"]] = relationship(
        back_populates="parent", foreign_keys=[parent_id]
    )
    parent: Mapped["Finding | None"] = relationship(
        back_populates="children", remote_side=[id], foreign_keys=[parent_id]
    )
    source_leads: Mapped[list["Lead"]] = relationship(back_populates="promoted_finding")


class FindingTag(Base):
    __tablename__ = "finding_tags"
    __table_args__ = (UniqueConstraint("finding_id", "tag", name="uq_finding_tag"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    finding_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    tag: Mapped[str] = mapped_column(String(48), index=True)

    finding: Mapped["Finding"] = relationship(back_populates="tags")


class FindingCrate(Base):
    __tablename__ = "finding_crates"
    __table_args__ = (UniqueConstraint("finding_id", "crate_name", name="uq_finding_crate"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    finding_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    crate_name: Mapped[str] = mapped_column(String(64), index=True)

    finding: Mapped["Finding"] = relationship(back_populates="crates")


class FindingFile(Base):
    __tablename__ = "finding_files"
    __table_args__ = (
        Index("ix_finding_files_path_lines", "file_path", "start_line", "end_line"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    finding_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    crate_name: Mapped[str] = mapped_column(String(64), default="", index=True)
    file_path: Mapped[str] = mapped_column(String(255), index=True)
    start_line: Mapped[int | None] = mapped_column(Integer, nullable=True)
    end_line: Mapped[int | None] = mapped_column(Integer, nullable=True)
    symbol: Mapped[str] = mapped_column(String(128), default="")
    note: Mapped[str] = mapped_column(String(255), default="")
    # Git blob id of the file when the finding was last checked against the code
    verified_hash: Mapped[str] = mapped_column(String(64), default="")

    finding: Mapped["Finding"] = relationship(back_populates="files")


class PullRequest(Base):
    """A pull request of the watched repository, as `cli.py sync-github` last saw it. Holds the open
    ones of everybody, because their files show where a new change would clash."""

    __tablename__ = "pull_requests"

    number: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    title: Mapped[str] = mapped_column(String(255), default="")
    author: Mapped[str] = mapped_column(String(64), default="")
    # DRAFT, OPEN, CLOSED or MERGED; empty until the first sync
    state: Mapped[str] = mapped_column(String(24), default="")
    ci: Mapped[str] = mapped_column(String(24), default="")
    unresolved: Mapped[int] = mapped_column(Integer, default=0)
    maintainer_note: Mapped[str] = mapped_column(Text, default="")
    maintainer_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Its commit on `main`, found there by the sync. A closed PR without one has not landed.
    landed_commit: Mapped[str] = mapped_column(String(64), default="")
    changed_files: Mapped[int] = mapped_column(Integer, default=0)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Last change that somebody should look at, and when somebody did
    news_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    seen_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    files: Mapped[list["PullRequestFile"]] = relationship(cascade="all, delete-orphan")


class PullRequestFile(Base):
    __tablename__ = "pull_request_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    pr_number: Mapped[int] = mapped_column(
        Integer, ForeignKey("pull_requests.number", ondelete="CASCADE"), index=True
    )
    file_path: Mapped[str] = mapped_column(String(255), index=True)


class FindingPr(Base):
    """What a PR is to a finding: `fixes` it, is one it `waits_for`, or is only `related`."""

    __tablename__ = "finding_prs"
    __table_args__ = (UniqueConstraint("finding_id", "pr_number", name="uq_finding_pr"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    finding_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    pr_number: Mapped[int] = mapped_column(
        Integer, ForeignKey("pull_requests.number", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(16), default="fixes", index=True)
    note: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    finding: Mapped["Finding"] = relationship(back_populates="pr_links")
    pull: Mapped["PullRequest"] = relationship()


class FindingRelation(Base):
    __tablename__ = "finding_relations"
    __table_args__ = (
        UniqueConstraint("from_id", "to_id", "kind", name="uq_finding_relation"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    from_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    to_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(32), index=True)
    reason: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    from_finding: Mapped["Finding"] = relationship(
        foreign_keys=[from_id], back_populates="outgoing_relations"
    )
    to_finding: Mapped["Finding"] = relationship(
        foreign_keys=[to_id], back_populates="incoming_relations"
    )


class FindingEvent(Base):
    __tablename__ = "finding_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    finding_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    event_type: Mapped[str] = mapped_column(String(32))
    summary: Mapped[str] = mapped_column(String(255))
    author: Mapped[str] = mapped_column(String(64), default="")
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    finding: Mapped["Finding"] = relationship(back_populates="events")


class Lead(Base):
    __tablename__ = "leads"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    fingerprint: Mapped[str | None] = mapped_column(String(191), unique=True, nullable=True, index=True)
    source: Mapped[str] = mapped_column(String(128), default="manual", index=True)
    status: Mapped[str] = mapped_column(String(24), default="new", index=True)
    title: Mapped[str] = mapped_column(String(255))
    summary: Mapped[str] = mapped_column(Text, default="")
    suggested_tags: Mapped[str] = mapped_column(String(255), default="")
    severity: Mapped[str] = mapped_column(String(24), default="medium")
    baseline_commit: Mapped[str] = mapped_column(String(64), default="")
    metrics_json: Mapped[str] = mapped_column(Text, default="")
    status_reason: Mapped[str] = mapped_column(Text, default="")
    promoted_finding_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("findings.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    files: Mapped[list["LeadFile"]] = relationship(
        back_populates="lead", cascade="all, delete-orphan"
    )
    promoted_finding: Mapped["Finding | None"] = relationship(back_populates="source_leads")


class LeadFile(Base):
    __tablename__ = "lead_files"
    __table_args__ = (Index("ix_lead_files_path_lines", "file_path", "start_line", "end_line"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    lead_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("leads.id", ondelete="CASCADE"), index=True
    )
    crate_name: Mapped[str] = mapped_column(String(64), default="", index=True)
    file_path: Mapped[str] = mapped_column(String(255), index=True)
    start_line: Mapped[int | None] = mapped_column(Integer, nullable=True)
    end_line: Mapped[int | None] = mapped_column(Integer, nullable=True)
    symbol: Mapped[str] = mapped_column(String(128), default="")

    lead: Mapped["Lead"] = relationship(back_populates="files")


class TestBaseline(Base):
    """Registry of tests with known timing baselines (e.g. intentionally heavy matrix tests)."""

    __tablename__ = "test_baselines"
    __table_args__ = (
        UniqueConstraint("crate_name", "test_name", "profile", name="uq_test_baseline"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    crate_name: Mapped[str] = mapped_column(String(64), default="", index=True)
    test_name: Mapped[str] = mapped_column(String(191), index=True)
    profile: Mapped[str] = mapped_column(String(32), default="llvm-cov")
    verdict: Mapped[str] = mapped_column(String(24), default="expected_slow", index=True)
    expected_max_seconds: Mapped[float] = mapped_column(Float, default=90.0)
    last_observed_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_seen_commit: Mapped[str] = mapped_column(String(64), default="")
    reason: Mapped[str] = mapped_column(String(255), default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class BenchRun(Base):
    """Shape benchmark measurements (`scx-lab` / custom `.rhai` cases) tracked across commits."""

    __tablename__ = "bench_runs"
    __table_args__ = (
        UniqueConstraint("case_name", "params_key", "mode", "commit_sha", name="uq_bench_run_point_commit"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_name: Mapped[str] = mapped_column(String(96), index=True)
    params_key: Mapped[str] = mapped_column(String(191), default="default", index=True)
    mode: Mapped[str] = mapped_column(String(16), default="sample", index=True)
    suite: Mapped[str] = mapped_column(String(32), default="gates", index=True)
    commit_sha: Mapped[str] = mapped_column(String(64), default="", index=True)
    outcome: Mapped[str] = mapped_column(String(32), default="clean", index=True)
    wall_ms: Mapped[float] = mapped_column(Float, default=0.0, index=True)
    work: Mapped[int] = mapped_column(BigInteger, default=0, index=True)
    faces: Mapped[int | None] = mapped_column(Integer, nullable=True)
    edges: Mapped[int | None] = mapped_column(Integer, nullable=True)
    us_per_work: Mapped[float | None] = mapped_column(Float, nullable=True)
    ms_per_face: Mapped[float | None] = mapped_column(Float, nullable=True)
    detail_json: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ─────────────────────────── the code index ───────────────────────────
#
# The symbols of scx and their relations, read from the files that the tool `code-index` writes (see
# `code.py`). All of it is derived: the names of these tables start with `code_`, and `backup.py`
# leaves every such table out. The rows are written and removed in bulk, so there are no ORM
# relationships and no foreign keys between them.

# On MariaDB these tables tell `Shape` from `shape`, and take any character of a doc comment.
_CODE_TABLE = {"mysql_charset": "utf8mb4", "mysql_collate": "utf8mb4_bin"}


class CodeIndex(Base):
    """One load of an index. One for each of a few commits is `ready`; the others stay as a record
    without rows."""

    __tablename__ = "code_index"
    __table_args__ = (_CODE_TABLE,)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # loading, ready, old or failed
    state: Mapped[str] = mapped_column(String(16), index=True)
    commit_sha: Mapped[str] = mapped_column(String(64), default="")
    # As git writes them; empty in files from before the tool wrote them
    commit_date: Mapped[str] = mapped_column(String(40), default="")
    commit_subject: Mapped[str] = mapped_column(Text, default="")
    # As the tool wrote it, such as 2026-12-31T17:20:00Z
    built_at: Mapped[str] = mapped_column(String(40), default="")
    tool: Mapped[str] = mapped_column(String(255), default="")
    folder: Mapped[str] = mapped_column(String(255), default="")
    started_at: Mapped[datetime] = mapped_column(DateTime)
    loaded_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # When it failed
    ended_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # What `meta.json` says there is. `symbols` are those of scx, without the external ones.
    files: Mapped[int] = mapped_column(Integer, default=0)
    symbols: Mapped[int] = mapped_column(Integer, default=0)
    external_symbols: Mapped[int] = mapped_column(Integer, default=0)
    edges: Mapped[int] = mapped_column(Integer, default=0)
    # Lines of the three files that are in the database so far
    rows_read: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str] = mapped_column(Text, default="")
    meta_json: Mapped[str] = mapped_column(Text().with_variant(MEDIUMTEXT(), "mysql", "mariadb"), default="")
    # Whether the rows of an old or failed load are gone
    cleared: Mapped[bool] = mapped_column(Boolean, default=False)
    # What the answers say about its pairs of similar symbols; empty if it has none loaded, and then
    # the note says why (empty too if there were no files of them)
    similar_json: Mapped[str] = mapped_column(Text, default="")
    similar_note: Mapped[str] = mapped_column(Text, default="")
    # The same two about the scores of its functions
    metrics_json: Mapped[str] = mapped_column(Text, default="", server_default="")
    metrics_note: Mapped[str] = mapped_column(Text, default="", server_default="")


class CodeFile(Base):
    __tablename__ = "code_files"
    __table_args__ = (_CODE_TABLE,)

    index_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("code_index.id", ondelete="CASCADE"), primary_key=True, autoincrement=False
    )
    n: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    path: Mapped[str] = mapped_column(String(512))
    crate: Mapped[str] = mapped_column(String(64))
    blob_id: Mapped[str] = mapped_column(String(64))
    line_count: Mapped[int] = mapped_column(Integer)


class CodeSymbol(Base):
    __tablename__ = "code_symbols"
    __table_args__ = (
        # An id can be longer than an index takes, so it is looked up by its sha1
        UniqueConstraint("index_id", "id_sha", name="uq_code_symbol_id"),
        Index("ix_code_symbols_name", "index_id", "name"),
        _CODE_TABLE,
    )

    index_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("code_index.id", ondelete="CASCADE"), primary_key=True, autoincrement=False
    )
    n: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    id: Mapped[str] = mapped_column(Text)
    id_sha: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(String(255))
    crate: Mapped[str] = mapped_column(String(64))
    # The type, trait or impl it belongs to, such as `<Thing as Shape>`; empty for most
    owner: Mapped[str] = mapped_column(Text)
    # scx, generated, std or crate; `external` is true for all but scx
    origin: Mapped[str] = mapped_column(String(16))
    external: Mapped[bool] = mapped_column(Boolean)
    # These five are null for an external symbol
    file: Mapped[int | None] = mapped_column(Integer, nullable=True)
    line: Mapped[int | None] = mapped_column(Integer, nullable=True)
    start_line: Mapped[int | None] = mapped_column(Integer, nullable=True)
    end_line: Mapped[int | None] = mapped_column(Integer, nullable=True)
    text_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    refs_in: Mapped[int] = mapped_column(Integer)
    refs_out: Mapped[int] = mapped_column(Integer)
    sig: Mapped[str] = mapped_column(Text)
    doc: Mapped[str] = mapped_column(Text)


class CodeEdge(Base):
    """`src` calls, uses or implements `dst`; both are the `n` of a symbol."""

    __tablename__ = "code_edges"
    __table_args__ = (Index("ix_code_edges_dst", "index_id", "dst"), _CODE_TABLE)

    index_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("code_index.id", ondelete="CASCADE"), primary_key=True, autoincrement=False
    )
    src: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    dst: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    times: Mapped[int] = mapped_column(Integer)
    # In the file of `src`
    first_line: Mapped[int] = mapped_column(Integer)


class CodeSimilar(Base):
    """Two symbols that are alike, `a` < `b`, as one scan of duplicates found it."""

    __tablename__ = "code_similar"
    __table_args__ = (_CODE_TABLE,)

    index_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("code_index.id", ondelete="CASCADE"), primary_key=True, autoincrement=False
    )
    a: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    b: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    # semantic or token
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    # 0 to 1. Not a `Float`: on MariaDB that would give back 0.93 as a little more or less.
    score: Mapped[float] = mapped_column(Double)
    # The size of what was compared, and the share of equal text, 0 to 1
    line_count: Mapped[int] = mapped_column(Integer)
    same: Mapped[float] = mapped_column(Double)


class CodeMetrics(Base):
    """What rust-code-analysis says about a function. An index need not have any."""

    __tablename__ = "code_metrics"
    __table_args__ = (_CODE_TABLE,)

    index_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("code_index.id", ondelete="CASCADE"), primary_key=True, autoincrement=False
    )
    # The `n` of a symbol
    n: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    cognitive: Mapped[int] = mapped_column(Integer)
    cyclomatic: Mapped[int] = mapped_column(Integer)
    # Lines with code
    ploc: Mapped[int] = mapped_column(Integer)
    # The maintainability index: lower is worse, and it can be below 0
    mi: Mapped[float] = mapped_column(Double)
