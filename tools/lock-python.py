"""Writes requirements/run.lock and requirements/dev.lock: every Python package the image installs,
at an exact version, with the checksum of the one file pip may take for it.

    docker compose -f docker-compose.dev.yml run --rm --no-deps py python tools/lock-python.py
    docker compose -f docker-compose.dev.yml run --rm --no-deps py python tools/lock-python.py --upgrade

Without `--upgrade` the versions of the lock files stay as they are, and only what is missing
(a new package in run.txt or dev.txt, a checksum) is added. With it, pip takes the newest
versions that the ranges in run.txt and dev.txt allow: a decision, because the tracker then runs
on packages nobody has tested yet.

It asks PyPI and installs nothing. The checksums are those of the wheels for this Python on
this machine, so run it in the `py` container: that is the Python of the image.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

FOLDER = Path(__file__).resolve().parent.parent / "requirements"
# The Python that has pip: in the image, `python` is the one of /venv, which has none
PYTHON = str(Path(sys.base_prefix) / "bin" / "python")
PIN = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s\\]+)")
HEAD = """\
# Written by tools/lock-python.py from {source}. Do not edit by hand.
# {what}
# Each with its exact version and the checksum of its wheel for Python {python} on Linux x86-64.
"""


def canonical(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def pins(lock: Path) -> dict[str, str]:
    """The versions a lock file names, by canonical name."""
    if not lock.is_file():
        return {}
    found = (PIN.match(line) for line in lock.read_text(encoding="utf-8").splitlines())
    return {canonical(m.group(1)): m.group(2) for m in found if m}


def resolve(sources: list[Path], keep: dict[str, str]) -> dict[str, tuple[str, str, str]]:
    """What pip would install for these files: name, version and checksum, by canonical name."""
    with tempfile.TemporaryDirectory() as tmp:
        report = Path(tmp) / "report.json"
        command = [PYTHON, "-m", "pip", "install", "--dry-run", "--ignore-installed", "--only-binary", ":all:"]
        command += ["--disable-pip-version-check", "--quiet", "--report", str(report)]
        for source in sources:
            command += ["-r", str(source)]
        if keep:
            constraints = Path(tmp) / "keep.txt"
            constraints.write_text("".join(f"{name}=={version}\n" for name, version in keep.items()), encoding="utf-8")
            command += ["-c", str(constraints)]
        subprocess.run(command, check=True)
        out = {}
        for item in json.loads(report.read_text(encoding="utf-8"))["install"]:
            name, version = item["metadata"]["name"], item["metadata"]["version"]
            checksum = item["download_info"].get("archive_info", {}).get("hashes", {}).get("sha256")
            if not checksum:
                sys.exit(f"PyPI gave no sha256 for {name} {version}: {item['download_info'].get('url')}")
            out[canonical(name)] = (name, version, checksum)
        return out


def write(lock: Path, source: str, what: str, packages: list[tuple[str, str, str]]) -> None:
    python = f"{sys.version_info.major}.{sys.version_info.minor}"
    lines = [HEAD.format(source=source, what=what, python=python)]
    lines += [f"{name}=={version} \\\n    --hash=sha256:{checksum}\n" for name, version, checksum in packages]
    lock.write_text("".join(lines), encoding="utf-8", newline="\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--upgrade", action="store_true", help="take the newest versions the ranges allow")
    args = parser.parse_args()

    run_lock, dev_lock = FOLDER / "run.lock", FOLDER / "dev.lock"
    before = pins(run_lock) | pins(dev_lock)
    keep = {} if args.upgrade else before

    run = resolve([FOLDER / "run.txt"], keep)
    both = resolve([FOLDER / "run.txt", FOLDER / "dev.txt"], keep | {k: v[1] for k, v in run.items()})
    assert all(both[name] == package for name, package in run.items()), "the tests would run on other packages"
    dev = {name: package for name, package in both.items() if name not in run}

    by_name = lambda packages: sorted(packages.values(), key=lambda p: canonical(p[0]))  # noqa: E731
    write(run_lock, "requirements/run.txt", "What the tracker runs with.", by_name(run))
    write(dev_lock, "requirements/dev.txt", "For the tests and the linter only, on top of run.lock.", by_name(dev))

    after = {name: package[1] for name, package in both.items()}
    changed = sorted(n for n in after.keys() | before.keys() if after.get(n) != before.get(n))
    print(f"run.lock: {len(run)} packages. dev.lock: {len(dev)} more.")
    for name in changed:
        print(f"  {name}: {before.get(name, 'new')} -> {after.get(name, 'gone')}")
    if not changed:
        print("  No version changed.")


if __name__ == "__main__":
    main()
