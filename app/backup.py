"""Full JSON backup of every table, and its restore into an empty database.

    python -m app.backup write  <folder>
    python -m app.backup restore <file>

The tables of the code index (`code_*`) are left out: they hold millions of rows that one command
makes again. The file says so under `left_out`.
"""

from datetime import UTC, date, datetime
import json
from pathlib import Path
import sys

from sqlalchemy import DateTime, MetaData, inspect, select, text
from sqlalchemy.engine import Engine

FORMAT = 1
LEFT_OUT = {
    "tables": "code_*",
    "why": "The code index is derived data. `cli.py index-code` loads it again from the files of the tool `code-index`.",
}


def is_derived(table: str) -> bool:
    return table.startswith("code_")


def _plain(v):
    return v.isoformat() if isinstance(v, (datetime, date)) else v


def dump(eng: Engine) -> dict:
    """Every table that is not derived, as it is in the database, whatever version of the schema
    that is."""
    meta = MetaData()
    meta.reflect(bind=eng, only=lambda name, _: not is_derived(name))
    with eng.connect() as conn:
        tables = {
            t.name: [{k: _plain(v) for k, v in row._mapping.items()} for row in conn.execute(select(t))]
            for t in meta.sorted_tables
        }
    return {"format": FORMAT, "written_at": datetime.now(UTC).isoformat(), "left_out": LEFT_OUT, "tables": tables}


def write_backup(eng: Engine, folder: Path, label: str = "backup") -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    path = folder / f"{label}-{stamp}.json"
    part = path.with_suffix(".part")
    part.write_text(json.dumps(dump(eng), ensure_ascii=False, indent=1), encoding="utf-8")
    part.replace(path)
    return path


def restore(eng: Engine, data: dict) -> dict[str, int]:
    """Fill an empty database with a backup of the same or an older schema, then migrate it. A code
    index that is there already does no harm: it stays as it is."""
    if data.get("format") != FORMAT:
        raise ValueError(f"Unknown backup format {data.get('format')!r}")
    from . import models  # noqa: F401  (registers the tables)
    from .db import Base
    from .schema import LATEST, MIGRATIONS, VERSION_TABLE

    versions = [r["version"] for r in data["tables"].get(VERSION_TABLE, [])]
    if max(versions, default=0) > LATEST:
        raise ValueError("The backup was written by a newer version of the tracker")

    kept_tables = [t for t in Base.metadata.sorted_tables if not is_derived(t.name)]
    insp = inspect(eng)
    if insp.has_table("findings"):
        with eng.connect() as conn:
            for t in kept_tables:
                if insp.has_table(t.name) and conn.execute(select(t).limit(1)).first():
                    raise ValueError(f"The database is not empty: `{t.name}` has rows")

    Base.metadata.create_all(bind=eng)
    counts: dict[str, int] = {}
    with eng.begin() as conn:
        parents: list[dict] = []
        for t in kept_tables:
            rows = []
            for raw in data["tables"].get(t.name, []):
                row = {k: v for k, v in raw.items() if k in t.c}
                for k, v in row.items():
                    if isinstance(v, str) and isinstance(t.c[k].type, DateTime):
                        row[k] = datetime.fromisoformat(v)
                if t.name == "findings" and row.get("parent_id"):
                    # A bundle can have a higher number than its parts.
                    parents.append({"i": row["id"], "p": row["parent_id"]})
                    row["parent_id"] = None
                rows.append(row)
            for row in rows:
                conn.execute(t.insert().values(**row))
            counts[t.name] = len(rows)
        for p in parents:
            conn.execute(text("UPDATE findings SET parent_id = :p WHERE id = :i"), p)

        conn.execute(
            text(
                f"CREATE TABLE IF NOT EXISTS {VERSION_TABLE}"
                " (version INTEGER PRIMARY KEY, name VARCHAR(128) NOT NULL, applied_at DATETIME NOT NULL)"
            )
        )
        conn.execute(text(f"DELETE FROM {VERSION_TABLE}"))
        from .schema import _mark

        for m in MIGRATIONS:
            if m.version not in versions:
                m.run(conn)
            _mark(conn, m)
    return counts


if __name__ == "__main__":
    from .db import engine, wait_for_db

    if len(sys.argv) != 3 or sys.argv[1] not in ("write", "restore"):
        sys.exit(__doc__)
    wait_for_db(engine)
    if sys.argv[1] == "write":
        print(write_backup(engine, Path(sys.argv[2])))
    else:
        print(restore(engine, json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))))
