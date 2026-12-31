"""Values that are worked out from all the tables, kept until something is written.

The heat of every finding and the graph take 50 to 200 ms to put together, and nearly every request
needs one of them. Both depend on nothing but the database, so they are kept until a commit, and a
minute at most: a claim runs out by the clock, not by a write. What is kept must not be changed.
"""

from collections.abc import Callable
import time

from sqlalchemy import event
from sqlalchemy.orm import Session

KEEP_SECONDS = 60.0
_changes = 0
_kept: dict[str, tuple[int, int, float, object]] = {}


@event.listens_for(Session, "after_commit")
def _something_changed(_session: Session) -> None:
    global _changes
    _changes += 1


def kept[T](db: Session, name: str, make: Callable[[Session], T]) -> T:
    """`make(db)`, or what it gave the last time if nothing was written since."""
    key = (id(db.get_bind()), _changes)
    had = _kept.get(name)
    if had and had[:2] == key and time.monotonic() - had[2] < KEEP_SECONDS:
        return had[3]  # type: ignore[return-value]
    value = make(db)
    _kept[name] = (*key, time.monotonic(), value)
    return value
