# Findings Tracker

A self-hosted service for findings, scanner leads, pull requests, and repository symbol maps. It has a FastAPI backend, a SQLAlchemy data layer, a MariaDB/SQLite database, and an Angular web app.

## Run

```bash
docker compose up -d --build
```

- Web: `http://127.0.0.1:8090/app`
- API: `http://127.0.0.1:8090/docs`
- Agent CLI: `python cli.py --help`
- Agent workflow: [AGENT_GUIDE.md](AGENT_GUIDE.md)
- Code-index format: [CODE_BROWSER.md](CODE_BROWSER.md)

Use `docker-compose.dev.yml` for isolated development; it uses port `8091` and a separate database.

```bash
C="docker compose -f docker-compose.dev.yml"
$C up -d api
$C run --rm py sh tools/check-api.sh
$C run --rm --no-deps web npm run check
$C run --rm browser
```

Do not run development checks against the live database. The development stack is disposable and never shares live volumes.

## Agent workflow

Start from the CLI, not by reading source broadly:

```bash
python cli.py sync-github
python cli.py attention
python cli.py next --limit 15
python cli.py symbols <symbol>
python cli.py callers <symbol>
python cli.py callees <symbol>
python cli.py tree <symbol> --up 3 --down 1
```

Most commands accept `--json` for machine-readable output. Use `python cli.py <command> --help` for exact arguments. The code index should be queried before reading a source file; it provides file locations, call/caller relations, and a file outline.

The durable workflow is:

1. Sync GitHub and handle `attention`.
2. Claim a finding before editing it.
3. Inspect the code index and map before reading source.
4. Update findings and PR links explicitly.
5. Use `land` only after verifying that the commit is on `main`.

Read [AGENT_GUIDE.md](AGENT_GUIDE.md) for complete CLI examples and status rules.

## Data model

- **Findings** are confirmed issues with structured sections, tags, files, relations, and optional PR links.
- **Leads** are unconfirmed scanner results; promotion creates or updates a finding.
- **Pull requests** contain GitHub state and changed-file data.
- **Code indexes** are derived, replaceable snapshots for specific commits.
- **Code relations** connect symbols within one code index; they are implementation edges, not findings.

Derived `code_*` tables are not included in JSON backups. Reload them with `python cli.py index-code`.

Deleting a code-index commit deletes its files, symbols, call edges, similarity pairs, and metrics through database `ON DELETE CASCADE` foreign keys. Finding, lead, PR, and finding-event data is independent and is not deleted.

## Development

The backend and CLI use Python 3.12:

```bash
python -m pytest -q
ruff check app tests tools cli.py
ruff format --check app tests tools cli.py
```

The Angular app uses Node 24:

```bash
cd frontend
npm ci
npm run check
```

Docker builds run both the backend and frontend checks. A build fails when either side fails.

## Schema changes

Migrations are append-only in `app/schema.py`.

1. Update `app/models.py`.
2. Append a new `Migration` without editing earlier migrations.
3. Keep migrations repeatable.
4. Add coverage to `tests/test_migrations.py`.
5. Only add columns or new structures. Never rename or drop a column in a migration.

Existing databases receive an automatic pre-migration backup under `BACKUP_DIR`. A database at a newer schema is rejected by older tracker images.

## Backups

```bash
python cli.py backup
python cli.py export --out /tmp/findings-export
docker compose run --rm tracker python -m app.backup restore /backups/<file>.json
```

Restore requires an empty database. Backups include findings and operational data, but exclude derived code-index tables.

## CI and releases

- Every push to `main` and every pull request runs lint, tests, builds, and the runtime-image check.
- The aggregate `CI passed` job is the branch-protection check.
- Pushes that change image inputs publish immutable `sha-<7>` images and the `main` tag.
- Version tags publish `major.minor.patch` images and GitHub releases.
