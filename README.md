# scx Findings Tracker (v3 — MariaDB + Leads + Findings + Heat + PR Bundles)

Self-hosted tracker for `tangency-labs/scx` backed by **MariaDB 11** + **FastAPI** + **SQLAlchemy 2.0**, with automated pytest verification baked into `docker build`.

## Data Model

- **Leads (`L-1`, `L-2`, …)** — Unconfirmed scanner signals (`cargo-crap`, `rust-code-analysis`, `jscpd`) stored in a dedicated `leads` table with deterministic `fingerprint` deduplication. Never consume Finding IDs until promoted.
- **Findings (`#1`, `#2`, …)** — Consecutive numeric IDs with flexible **tags** (`bug`, `clone`, `perf`, `debt`, `feat`, …), optional `legacy_id` (`bugs-0013` carried over from earlier markdown/SQLite), **PR-aligned sections** (`problem`, `cause`, `plan`, `verification`, `scope_notes`), **Heat Index** (`0–100`), **PR Bundles** (`parent_id` trees), and typed **Relations** (`depends_on`, `found_during`, `overlaps`, `folded_into`, `supersedes`, `related`).

## Quick Start (MariaDB + Tracker)

```powershell
cd tracker      # this folder
docker compose up -d --build
```

- `docker build` runs the tests; an image that fails them is not made.
- An empty database takes over `tracker/data/findings.db` and `..\..\solidcraft_scx_findings\*.md` on its first start.
- **Web UI:** http://127.0.0.1:8090 (`/#13` opens a finding, `/#attention` a tab)
- **API Docs:** http://127.0.0.1:8090/docs
- **Agent CLI Guide:** [`AGENT_GUIDE.md`](AGENT_GUIDE.md)

## Backups

```powershell
python .\tracker\cli.py backup                     # everything, as one JSON file in tracker\backups
python .\tracker\cli.py export --out D:\somewhere   # all findings as markdown, into an empty folder
```

To restore, stop the tracker, give it an **empty** database, and run:

```powershell
docker compose run --rm tracker python -m app.backup restore /backups/<file>.json
```

A backup of an older schema is brought up to date on the way. A database that holds anything is refused.

## Changing the schema

The database has a version (table `schema_migrations`). At start, `app/schema.py` runs the migrations it has not seen, after writing a backup to `backups/`. If no backup can be written, nothing is changed. An older tracker refuses a newer database.

To change it: edit `app/models.py`, append a `Migration` to the list in `app/schema.py`, and add a test to `tests/test_migrations.py`. The rules are at the top of `schema.py`; the main ones are to only add columns, and never to edit a migration that has run.

## The code index

The tables `code_*` hold the symbols of scx and their relations, for a few commits side by side (the newest `CODE_INDEX_KEEP`, default 4), and pairs of similar symbols. `..\code-index\run_index.ps1` makes the four files in `..\target\code-index\` (rust-analyzer in a container without network, about 15 minutes), and the tracker loads them (about a minute):

```powershell
..\code-index\run_index.ps1               # ends with the line below, unless -NoIngest is given
python .\cli.py index-code                 # waits until the new index is in use; --no-wait does not
```

- One index per commit. A load replaces only the index of the same commit, in one transaction; the newest commit answers when none is named (`--commit`, `commit=`, the choice on the page), and two commits can be compared (`code-diff`, `--since`, "Compare with"). `python cli.py indexes` lists them, `drop-index` removes one. Another commit than the newest: `..\code-index\run_index.ps1 -Repo <clone with history> -Commit <rev>`.
- Pairs of similar symbols come from the duplicate scanner: `..\code-index\run_similar.ps1` writes them beside the index, and `index-code` or `index-similar` reads them. Only pairs above a threshold exist, so most symbols have none.
- Scores of functions (cognitive, cyclomatic, lines of code, maintainability index) are optional. `..\code-index\run_scores.ps1` takes them from the reports of `..\rust-code-analysis\run_metrics.ps1` and writes them beside the index, and `index-code` or `index-metrics` reads them. Reports of another commit than the index are refused.
- While it loads, the index in use stays. If the load fails (a wrong format, files that do not fit each other), the one in use stays, and the command says why.
- `GET /api/code/index` shows the index in use (`current`), a load that runs (`loading`) and one that failed since (`failed`). If the tracker stops during a load, the load counts as failed: start it again.
- **It is not in the backup**: it is derived, and loading it again is one command. Every table whose name starts with `code_` is left out, also of the backup before a migration, and the file says so under `left_out`. After a restore, run `index-code`.
- The index does not follow `repo\` by itself. After `sync_main.ps1` the page and the CLI say that the clone is at another commit, until the two commands above have run again.
- Each index takes about 200 MB in MariaDB (1.37 million relations) and, while it is asked, about 50 MB of memory for the search.
- `app/code.py` has the loading and the questions, `CODE_BROWSER.md` the format of the files and of the answers, `..\code-index\README.md` how the files are made and what the index does not see. Text columns are cut on the way in: a signature at 4,000 characters, a doc line at 1,000.
- The page is `/app/code`; the commands are `symbols`, `crates`, `files`, `outline`, `tree`, `callers`, `callees`, `similar`, `indexes`, `code-diff` (`python cli.py <command> --help`).

## Working on the tracker

Everything is built, checked and tried in containers; nothing is installed on the host. A
development copy runs beside the live tracker, with its own database, port and volumes
(`docker-compose.dev.yml`, project `scx-tracker-dev`). It never touches the live one.

```bash
C="docker compose -f docker-compose.dev.yml"
$C up -d api                                   # the copy: http://127.0.0.1:8091
$C run --rm py sh tools/check-api.sh           # backend: ruff, format check, pytest
$C run --rm --no-deps web npm run check        # web app: prettier, eslint, vitest, build
$C run --rm browser                            # the built app in headless Chrome (below)
$C run --rm browser node --test api.cjs        # the API on the real data of the copy
$C run --rm browser node --test write.cjs      # the writing actions, on records it makes itself
$C run --rm browser node shoot.cjs /map        # a picture of a page, in frontend/e2e/out/
```

- `api` runs the source of `app/` and serves the web app as built into `static/app`, so a
  change shows after `$C restart api` (backend) or a build (web app).
- The copy starts empty. Fill it from a backup of the live tracker: `python cli.py backup`,
  then `$C run --rm py python -m app.backup restore /live-backups/<file>`.
- `browser` is the official Puppeteer image. Its checks (`frontend/e2e/check.cjs`): every page
  loads without an error in the console, passes the axe rules for WCAG A and AA by day and by
  night, each list shows the number the API gives for the same filter, and the map can be
  walked.
- The web app lives in `frontend/` (its README says how it is put together). It is the only
  front end: the tracker serves it at `/app`, and `/` and the addresses of the pages before it
  (`/finding/13`, `/#13`) lead into it.
- The containers of the copy are stages of the one `Dockerfile` (`dev` for `api` and `py`,
  `node` for `web`), so they have the Python and the packages of the live image.
- Everything fetched is pinned: the Node and the Python base by digest in the `Dockerfile`, the
  Puppeteer image by digest in `docker-compose.dev.yml`, the Python packages by version and
  checksum, the npm packages by `frontend/package-lock.json`. `mariadb:11` is named by tag, as in
  `docker-compose.yml`. A package or image is only added with the owner's consent.

### Python packages

`requirements/run.txt` names what the tracker runs with, `requirements/dev.txt` what only the
tests and the linter need, both as ranges. What is installed is in `run.lock` and `dev.lock`:
every package at an exact version with the checksum of its file, and pip takes nothing else.

```bash
$C run --rm --no-deps py python tools/lock-python.py             # adds what is missing, keeps every version
$C run --rm --no-deps py python tools/lock-python.py --upgrade   # the newest versions the ranges allow
```

`--upgrade` is a decision, like a new package: the tracker would run on versions nobody has
tested. After either, build the image and run every check before it goes live.

### Taking a change live

The `Dockerfile` builds in stages: the web app with its checks (format, lint, unit tests), the
Python packages, the backend's checks, and last the image that runs. No image comes out unless
both sets of checks passed. The image that runs holds Python, the locked packages, `app/` and
the built web app, and nothing to test, build or install with. The tracker runs in it as a user
without rights on a read-only file system (`docker-compose.yml`); it can write to `/backups`.

```bash
$C run --rm py sh tools/check-api.sh && $C run --rm --no-deps web npm run check && $C run --rm browser
docker build --build-arg REVISION=$(git rev-parse --short HEAD) -t scx-findings-tracker:candidate .   # the live tracker is untouched

# The candidate under the restrictions of the live service, on the development database
docker run -d --rm --name scx-tracker-candidate --network scx-tracker-dev_default \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e "DATABASE_URL=mysql+pymysql://scx:scxpass@db:3306/scx_findings?charset=utf8mb4" \
  -e REPO_DIR=/repo -v "$(pwd)/../repo:/repo:ro" scx-findings-tracker:candidate
$C run --rm -e APP_URL=http://scx-tracker-candidate:8090/app browser
$C run --rm -e APP_URL=http://scx-tracker-candidate:8090/app browser node --test api.cjs
docker stop scx-tracker-candidate

python cli.py backup
docker tag scx-findings-tracker:candidate scx-findings-tracker:v7     # the next free number: an image that was live keeps its number
docker tag scx-findings-tracker:candidate scx-findings-tracker:latest
docker compose up -d --no-build --no-deps tracker   # the live tracker, a few seconds away; the database stays up

# A look at the live tracker that can change nothing there
$C run --rm -e READ_ONLY=1 -e APP_URL=http://host.docker.internal:8090/app -e ONLY="by day" browser
```

- **What a build fetches.** The first build on a machine, and a build after
  `frontend/package-lock.json`, a lock file in `requirements/` or a digest in the `Dockerfile`
  changed, fetches from npm, PyPI or Docker Hub: the pinned files and nothing else. Every other
  build takes those stages from Docker's store and fetches nothing.
- **Which code runs.** `GET /api/health` has `revision`, the commit the image was built from
  (`null` in the development copy). `docker compose build` works too, but leaves it empty.
- **Going back.** Tag the image with the number before as `latest`
  (`docker tag scx-findings-tracker:v5 scx-findings-tracker:latest`), then the same
  `docker compose up` line. `v6` is the image that is live since 2026-12-31, at schema 7. `v5` is
  the one before it, at schema 6, without the code index. An image from before a migration
  cannot open the database after it: restore the backup that the tracker wrote before the
  migration.

### On GitHub

- **Checks** (`.github/workflows/ci.yml`): every push to `main` and every pull request. Lint of
  both sides first, then tests and builds, then the image. `CI passed` is the last job and the one
  to require before merging: it is green only if all others are.
- **Images** (`.github/workflows/publish.yml`), at `ghcr.io/<owner>/<repository>`: every push to
  `main` that changes the image's source or dependencies (the list `paths` in the file) as
  `sha-<7 digits>`, the newest one also as `main`. Other pushes publish nothing. A tag `v1.2.3`
  always gives the image `1.2.3`, `latest` if no higher version exists, and a GitHub release.
  `v1.2.3-rc.1` gives a pre-release.

## Tests

```bash
docker compose -f docker-compose.dev.yml run --rm py sh tools/check-api.sh
```

## Importing markdown

`cli.py import-md` takes over new and changed files. A finding that was edited in the tracker is never overwritten: if its file changed too, it is listed as a conflict.
