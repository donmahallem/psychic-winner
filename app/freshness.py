"""Whether the files of a finding changed since somebody checked it against the code.

`repo/` is a shallow clone, so older commits cannot be compared there. Each location therefore keeps
the git blob id its file had, which is the same in every clone (`git rev-parse <commit>:<path>`).
"""

from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import threading

from .models import Finding, FindingFile

# The ids of the files of a commit: (repository, commit) -> {path: id}. Reading a file through
# the mount is slow (see `repo.py`), so each is read once for a commit.
_ids: dict[tuple[str, str], dict[str, str]] = {}
_roots: dict[str, Path] = {}
_lock = threading.Lock()
WARM_THREADS = 16


def blob_id(data: bytes) -> str:
    """Git's id of a text file. A Windows checkout may have CRLF where the repository has LF."""
    data = data.replace(b"\r\n", b"\n")
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def _root(repo: Path) -> Path:
    key = str(repo)
    with _lock:
        root = _roots.get(key)
    if root is None:
        root = repo.resolve()
        with _lock:
            _roots[key] = root
    return root


def _read_id(repo: Path, path: str) -> str:
    try:
        target = (repo / path).resolve()
        if not target.is_relative_to(_root(repo)):
            return ""
        return blob_id(target.read_bytes())
    except OSError:
        return ""


def file_id(repo: Path, head: str, path: str) -> str:
    """The id of a file in `repo`, or "" if it is not there. Read once for each commit."""
    if not head:
        return _read_id(repo, path)
    key = (str(repo), head)
    with _lock:
        known = _ids.get(key, {}).get(path)
    if known is not None:
        return known
    out = _read_id(repo, path)
    with _lock:
        if key not in _ids:
            # Keep the commit before as well: a request that began with it may still be running
            for old in list(_ids)[:-1]:
                del _ids[old]
            _ids[key] = {}
        _ids[key][path] = out
    return out


def warm(repo: Path, head: str, paths: Iterable[str]) -> int:
    """Read the ids of these files ahead of the requests, several at a time."""
    todo = sorted(set(paths))
    if head and todo:
        with ThreadPoolExecutor(WARM_THREADS) as pool:
            list(pool.map(lambda p: file_id(repo, head, p), todo))
    return len(todo)


def freshness(f: Finding, repo: Path, head: str) -> tuple[str, list[str]]:
    """`fresh`, `changed` (with the files) or `unknown` when nothing was recorded to compare with."""
    if not head or not f.files:
        return "unknown", []
    changed, unknown = set(), False
    for path, was in {(loc.file_path, loc.verified_hash) for loc in f.files}:
        if not was:
            unknown = True
        elif file_id(repo, head, path) != was:
            changed.add(path)
    if changed:
        return "changed", sorted(changed)
    return ("unknown" if unknown else "fresh"), []


def file_freshness(loc: FindingFile, repo: Path, head: str) -> str:
    """The same for one location. A file that is gone has changed."""
    if not head or not loc.verified_hash:
        return "unknown"
    return "fresh" if file_id(repo, head, loc.file_path) == loc.verified_hash else "changed"


def record(f: Finding, repo: Path, head: str) -> int:
    """Note that the finding was checked against the current files."""
    if not head:
        return 0
    for loc in f.files:
        loc.verified_hash = file_id(repo, head, loc.file_path)
    f.last_verified_commit = head
    return len(f.files)
