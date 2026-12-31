#!/bin/sh
# Everything the backend has to pass before a commit. Runs in the `py` container:
#   docker compose -f docker-compose.dev.yml run --rm py sh tools/check-api.sh
set -eu
cd "$(dirname "$0")/.."
echo "== ruff check"
ruff check app tests tools cli.py
echo "== ruff format --check"
ruff format --check app tests tools cli.py
echo "== pytest"
python -m pytest -q
