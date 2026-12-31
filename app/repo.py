"""The commit that `repo/` is at, read off the request path.

`repo/` reaches the container through a bind mount. From a Windows host a file operation there
takes a few milliseconds while the disk is idle and 50 to 150 ms while it is busy. On 2026-12-31
that made 0.6 s for the two small files that name the commit, on every request, and 48 s for the
files of all findings.

So a request that only shows something uses what a thread read at most `POLL_SECONDS` ago.
Whatever records the commit or a file id (a new finding, `verify`, `stale`) asks with `fresh=True`
and reads at once.
"""

from collections.abc import Callable
import os
from pathlib import Path
import threading
import time

# 0: read at every call, as the tests want it
POLL_SECONDS = float(os.environ.get("REPO_POLL_SECONDS", "5"))


def read_head(repo_dir: Path) -> str:
    """The short commit id (10 characters) from `<repo>/.git/HEAD`, without calling git."""
    git_dir = repo_dir / ".git"
    try:
        head = (git_dir / "HEAD").read_text(encoding="utf-8", errors="replace").strip()
        if not head.startswith("ref:"):
            return head[:10]
        ref = head.split(":", 1)[1].strip()
        try:
            return (git_dir / ref).read_text(encoding="utf-8", errors="replace").strip()[:10]
        except OSError:
            pass
        for line in (git_dir / "packed-refs").read_text(encoding="utf-8", errors="replace").splitlines():
            if not line.startswith("#") and line.endswith(" " + ref):
                return line.split()[0][:10]
    except OSError:
        pass
    return ""


class Watch:
    """Remembers the commit of each repository it was asked about, and looks again by itself."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._heads: dict[Path, str] = {}
        self._thread: threading.Thread | None = None
        # Called in a thread of its own when a repository is at another commit than before
        self.on_change: Callable[[Path, str], None] | None = None

    def head(self, repo_dir: Path, fresh: bool = False) -> str:
        if POLL_SECONDS <= 0 or fresh:
            return self.look(repo_dir)
        with self._lock:
            known = self._heads.get(repo_dir)
        return self.look(repo_dir) if known is None else known

    def look(self, repo_dir: Path) -> str:
        """Read the commit now. Starts the thread that keeps looking, unless `POLL_SECONDS` is 0."""
        head = read_head(repo_dir)
        with self._lock:
            changed = self._heads.get(repo_dir) != head
            self._heads[repo_dir] = head
            start = POLL_SECONDS > 0 and self._thread is None
            if start:
                self._thread = threading.Thread(target=self._keep_looking, name="repo-watch", daemon=True)
        if start and self._thread:
            self._thread.start()
        if changed and head and self.on_change and POLL_SECONDS > 0:
            threading.Thread(target=self.on_change, args=(repo_dir, head), name="repo-warm", daemon=True).start()
        return head

    def _keep_looking(self) -> None:
        while POLL_SECONDS > 0:
            time.sleep(POLL_SECONDS)
            with self._lock:
                dirs = list(self._heads)
            for d in dirs:
                try:
                    self.look(d)
                except Exception as e:  # noqa: BLE001  (the thread must outlive a bad read)
                    print(f"[repo] could not read {d}: {e}", flush=True)


watch = Watch()
