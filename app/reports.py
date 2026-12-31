"""Read-only summary readers for `target/crap`, `target/rca`, and `target/jscpd` reports."""

import hashlib
import json
from pathlib import Path


def repo_path(name: str) -> str:
    """A file as findings name it, from the root of the repository. The scans run inside `crates/`."""
    p = name.replace("\\", "/").removeprefix("./")
    return f"crates/{p}" if p.startswith("scx-") else p


def _iter_rca_spaces(space: dict, fpath: str):
    yield fpath, space
    for ch in space.get("spaces") or []:
        yield from _iter_rca_spaces(ch, fpath)


def read_crap_reports(reports_root: Path, limit: int | None = None) -> list[dict]:
    crap_dir = reports_root / "crap"
    if not crap_dir.is_dir():
        return []
    rows: list[dict] = []
    for p in sorted(crap_dir.glob("crap-*.json")):
        try:
            data = json.loads(p.read_text(encoding="utf-8", errors="replace"))
        except (OSError, json.JSONDecodeError):
            continue
        entries = data.get("entries") if isinstance(data, dict) else []
        for e in entries or []:
            if not isinstance(e, dict):
                continue
            rows.append(
                {
                    "source": f"cargo-crap ({p.name})",
                    "crate": e.get("crate", ""),
                    "file": repo_path(e.get("file", "")),
                    "line": e.get("line"),
                    "symbol": e.get("function", ""),
                    "crap": e.get("crap", 0.0),
                    "cyclomatic": e.get("cyclomatic", 0.0),
                    "coverage": e.get("coverage", 0.0),
                }
            )
    rows.sort(key=lambda r: float(r.get("crap") or 0.0), reverse=True)
    return rows[:limit]


def read_rca_reports(reports_root: Path, limit: int | None = None) -> list[dict]:
    rca_dir = reports_root / "rca" / "metrics"
    if not rca_dir.is_dir():
        return []
    rows: list[dict] = []
    for p in rca_dir.rglob("*.json"):
        try:
            data = json.loads(p.read_text(encoding="utf-8", errors="replace"))
        except (OSError, json.JSONDecodeError):
            continue
        name = repo_path(data.get("name") or str(p.relative_to(rca_dir)))
        parts = name.replace("\\", "/").split("/")
        crate = parts[1] if len(parts) >= 2 and parts[0] == "crates" else ""
        for fpath, sp in _iter_rca_spaces(data, name):
            if sp.get("kind") != "function":
                continue
            # A closure has no name to find it by, and its function's sum already contains it.
            if sp.get("name") in (None, "", "<anonymous>"):
                continue
            m = sp.get("metrics") or {}
            cog = (m.get("cognitive") or {}).get("sum", 0.0)
            cyc = (m.get("cyclomatic") or {}).get("sum", 0.0)
            ploc = (m.get("loc") or {}).get("ploc", 0.0)
            if cog < 15 and cyc < 15:
                continue
            rows.append(
                {
                    "source": "rust-code-analysis",
                    "crate": crate,
                    "file": fpath,
                    "line": sp.get("start_line"),
                    "end_line": sp.get("end_line"),
                    "symbol": sp.get("name", ""),
                    "cognitive": cog,
                    "cyclomatic": cyc,
                    "ploc": ploc,
                }
            )
    rows.sort(key=lambda r: float(r.get("cognitive") or 0.0), reverse=True)
    return rows[:limit]


def _span(side: dict) -> int:
    start, end = (side.get("startLoc") or {}).get("line"), (side.get("endLoc") or {}).get("line")
    return end - start + 1 if start and end else 0


def read_jscpd_reports(reports_root: Path, limit: int | None = None) -> list[dict]:
    jscpd_dir = reports_root / "jscpd"
    if not jscpd_dir.is_dir():
        return []
    rows: list[dict] = []
    for sub in ("semantic", "base"):
        rp = jscpd_dir / sub / "jscpd-report.json"
        if not rp.is_file():
            continue
        try:
            data = json.loads(rp.read_text(encoding="utf-8", errors="replace"))
        except (OSError, json.JSONDecodeError):
            continue
        for dup in data.get("duplicates") or []:
            f1 = dup.get("firstFile") or {}
            f2 = dup.get("secondFile") or {}
            p1 = repo_path(f1.get("name", ""))
            p2 = repo_path(f2.get("name", ""))
            if not p1 or not p2:
                continue
            rows.append(
                {
                    "source": f"jscpd-{sub}",
                    "file_a": p1,
                    "start_a": (f1.get("startLoc") or {}).get("line"),
                    "end_a": (f1.get("endLoc") or {}).get("line"),
                    "file_b": p2,
                    "start_b": (f2.get("startLoc") or {}).get("line"),
                    "end_b": (f2.get("endLoc") or {}).get("line"),
                    # The shorter side: a long function that is like a short one is no long copy.
                    "lines": min(_span(f1), _span(f2)) or dup.get("lines", 0),
                    "tokens": dup.get("tokens", 0),
                    # A copy found by its text is exact.
                    "similarity": float(dup.get("similarity") or 1.0),
                    "digest": hashlib.sha1(
                        " ".join((dup.get("fragment") or "").split()).encode("utf-8")
                    ).hexdigest()[:16],
                }
            )
    rows.sort(key=lambda r: int(r.get("lines") or 0) * r["similarity"], reverse=True)
    return rows[:limit]
