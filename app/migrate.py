"""Carry over data from a legacy SQLite `findings.db` into the current MariaDB/SQLite schema."""

from pathlib import Path
import shutil
import sqlite3
import tempfile

from sqlalchemy import select
from sqlalchemy.orm import Session

from .importer import TOPIC_TO_TAG, extract_sections
from .models import (
    Finding,
    FindingCrate,
    FindingEvent,
    FindingFile,
    FindingRelation,
    FindingTag,
    Lead,
    LeadFile,
)


def _cols(conn: sqlite3.Connection, table: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {r[1] for r in rows}


def _has_table(conn: sqlite3.Connection, table: str) -> bool:
    r = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ).fetchone()
    return r is not None


def migrate_from_sqlite(db: Session, sqlite_path: Path) -> dict:
    """Idempotently migrate all findings, leads, files, crates, relations, and events from
    a legacy SQLite database (with string IDs like `bugs-0001`) into the v2 consecutive-ID schema."""
    if not sqlite_path.is_file():
        return {"error": f"SQLite file not found: {sqlite_path}", "findings_migrated": 0}

    # Copy DB (+ any WAL/SHM sidecars) to a writable temp dir so `:ro` mounts with WAL mode work.
    tmp_dir = tempfile.TemporaryDirectory(prefix="scx_sqlite_mig_")
    tmp_db = Path(tmp_dir.name) / sqlite_path.name
    shutil.copy2(sqlite_path, tmp_db)
    for suffix in ("-wal", "-shm"):
        sidecar = sqlite_path.with_name(sqlite_path.name + suffix)
        if sidecar.is_file():
            shutil.copy2(sidecar, Path(tmp_dir.name) / sidecar.name)

    src = sqlite3.connect(str(tmp_db))
    src.row_factory = sqlite3.Row
    try:
        if not _has_table(src, "findings"):
            return {"error": "No `findings` table in SQLite source", "findings_migrated": 0}

        fcols = _cols(src, "findings")
        legacy_to_new: dict[str, int] = {
            lid: fid
            for lid, fid in db.execute(
                select(Finding.legacy_id, Finding.id).where(Finding.legacy_id.is_not(None))
            ).all()
        }
        existing_fps = set(
            db.scalars(select(Lead.fingerprint).where(Lead.fingerprint.is_not(None))).all()
        )

        findings_migrated = 0
        leads_migrated = 0
        parent_links: list[tuple[str, str]] = []

        for row in src.execute("SELECT * FROM findings ORDER BY id").fetchall():
            old_id = str(row["id"])
            status = row["status"] or "open"
            topic = row["topic"] if "topic" in fcols else "bugs"
            tag = TOPIC_TO_TAG.get(topic, topic or "bug")
            body = row["body_md"] if "body_md" in fcols else (row["notes_md"] if "notes_md" in fcols else "")

            # Carry over legacy `potential` / `lead` rows into the dedicated `leads` table
            if status in ("potential", "lead"):
                fp = row["fingerprint"] if "fingerprint" in fcols else f"legacy:{old_id}"
                if fp and fp in existing_fps:
                    continue
                lead = Lead(
                    fingerprint=fp[:191] if fp else None,
                    source=(row["source"] or "manual")[:128],
                    status="new",
                    title=(row["title"] or old_id)[:255],
                    summary=body or "",
                    suggested_tags=tag,
                    severity=row["severity"] or "medium",
                )
                db.add(lead)
                db.flush()
                if _has_table(src, "finding_files"):
                    for fl in src.execute(
                        "SELECT * FROM finding_files WHERE finding_id = ?", (old_id,)
                    ).fetchall():
                        lead.files.append(
                            LeadFile(
                                file_path=(fl["file_path"] or "")[:255],
                                crate_name=(fl["crate_name"] or "")[:64],
                                start_line=fl["start_line"],
                                end_line=fl["end_line"],
                                symbol=(fl["symbol"] or "")[:128],
                            )
                        )
                if fp:
                    existing_fps.add(fp)
                leads_migrated += 1
                continue

            if old_id in legacy_to_new:
                continue

            sections = extract_sections(body or "")
            f = Finding(
                legacy_id=old_id[:32],
                title=(row["title"] or old_id)[:255],
                status=status if status in ("open", "in_review", "partial", "blocked", "done", "wontfix") else "open",
                severity=row["severity"] or "medium",
                advice=(row["advice"] or "")[:255] if "advice" in fcols else "",
                baseline_commit=(row["baseline_commit"] or "")[:64] if "baseline_commit" in fcols else "",
                source=(row["source"] or "manual")[:128] if "source" in fcols else "manual",
                upstream_crate=(row["upstream_crate"] or "")[:64] if "upstream_crate" in fcols else "",
                pr_number=row["pr_number"] if "pr_number" in fcols else None,
                pr_url=(row["pr_url"] or "")[:255] if "pr_url" in fcols else "",
                pr_state=(row["pr_state"] or "")[:24] if "pr_state" in fcols else "",
                pr_ci=(row["pr_ci"] or "")[:24] if "pr_ci" in fcols else "",
                pr_note=(row["pr_note"] or "")[:255] if "pr_note" in fcols else "",
                issue_number=row["issue_number"] if "issue_number" in fcols else None,
                problem=sections["problem"],
                cause=sections["cause"],
                plan=sections["plan"],
                verification=sections["verification"],
                scope_notes=sections["scope_notes"],
                notes_md=body or "",
                impact=row["impact"] if "impact" in fcols else None,
                confidence=row["confidence"] if "confidence" in fcols else None,
                effort=row["effort"] if "effort" in fcols else None,
                conflict_risk=row["conflict_risk"] if "conflict_risk" in fcols else None,
                maintainer_signal=row["maintainer_signal"] if "maintainer_signal" in fcols else None,
                source_md_file=(row["source_md_file"] or "")[:255] if "source_md_file" in fcols else "",
            )
            db.add(f)
            db.flush()
            legacy_to_new[old_id] = f.id
            f.tags.append(FindingTag(tag=tag))

            if "parent_id" in fcols and row["parent_id"]:
                parent_links.append((old_id, str(row["parent_id"])))

            if _has_table(src, "finding_crates"):
                seen_c: set[str] = set()
                for cr in src.execute(
                    "SELECT crate_name FROM finding_crates WHERE finding_id = ?", (old_id,)
                ).fetchall():
                    cname = (cr["crate_name"] or "")[:64]
                    if cname and cname not in seen_c:
                        f.crates.append(FindingCrate(crate_name=cname))
                        seen_c.add(cname)

            if _has_table(src, "finding_files"):
                for fl in src.execute(
                    "SELECT * FROM finding_files WHERE finding_id = ?", (old_id,)
                ).fetchall():
                    f.files.append(
                        FindingFile(
                            file_path=(fl["file_path"] or "")[:255],
                            crate_name=(fl["crate_name"] or "")[:64],
                            start_line=fl["start_line"],
                            end_line=fl["end_line"],
                            symbol=(fl["symbol"] or "")[:128],
                            note=(fl["note"] or "")[:255] if "note" in fl.keys() else "",
                        )
                    )

            f.events.append(
                FindingEvent(
                    event_type="migrated",
                    summary=f"Migrated from SQLite ({old_id} -> #{f.id})",
                )
            )
            findings_migrated += 1

        db.flush()

        # Re-link parent bundles
        for child_old, parent_old in parent_links:
            cid = legacy_to_new.get(child_old)
            pid = legacy_to_new.get(parent_old)
            if cid and pid and cid != pid:
                ch = db.get(Finding, cid)
                if ch:
                    ch.parent_id = pid

        # Re-link relations
        relations_migrated = 0
        if _has_table(src, "finding_relations"):
            for rel in src.execute("SELECT * FROM finding_relations").fetchall():
                fa = legacy_to_new.get(str(rel["from_id"]))
                fb = legacy_to_new.get(str(rel["to_id"]))
                if not fa or not fb or fa == fb:
                    continue
                kind = "folded_into" if rel["kind"] == "duplicates" else rel["kind"]
                exists = db.scalar(
                    select(FindingRelation.id).where(
                        FindingRelation.from_id == fa,
                        FindingRelation.to_id == fb,
                        FindingRelation.kind == kind,
                    )
                )
                if not exists:
                    db.add(
                        FindingRelation(
                            from_id=fa,
                            to_id=fb,
                            kind=kind,
                            reason=(rel["reason"] or "")[:255],
                        )
                    )
                    relations_migrated += 1

        db.commit()
        return {
            "findings_migrated": findings_migrated,
            "leads_migrated": leads_migrated,
            "relations_migrated": relations_migrated,
        }
    finally:
        src.close()
        tmp_dir.cleanup()
