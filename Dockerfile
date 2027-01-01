# The tracker's image, built in stages. Only the last stage runs; the others build and check.
#
#   node      Node with the settings of the Angular workspace (also the `web` tool container)
#   web       installs the npm packages, checks the web app (format, lint, unit tests), builds it
#   python    Python with the settings that every Python stage shares
#   deps      the packages the tracker runs with, in /venv
#   dev       deps plus pytest, httpx and ruff (also the `api` and `py` containers of the copy)
#   test      lint and the test suite of the backend
#   runtime   Python, /venv, app/ and the built web app, run by a user without rights
#
#   docker build --build-arg REVISION=$(git rev-parse --short HEAD) -t scx-findings-tracker:candidate .
#
# An image exists only if `web` and `test` passed. Everything that is fetched is pinned: the two
# base images by digest, the Python packages by version and checksum (requirements/*.lock), the
# npm packages by frontend/package-lock.json. Docker keeps the stages that fetch, so a build
# after a change of code fetches nothing. README.md, "Taking a change live", has the rest.

# A newer base is a decision and not an accident: change the digest here, nowhere else.
ARG NODE_IMAGE=node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
ARG PYTHON_IMAGE=python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76


# ───────────────────────────── The web app ─────────────────────────────

FROM ${NODE_IMAGE} AS node

ENV CI=true \
    NG_CLI_ANALYTICS=false

# The build writes to ../static/app, as it does on a host. Node's own user, not root.
RUN mkdir -p /tracker/frontend/node_modules /tracker/static /home/node/.npm \
    && chown -R node:node /tracker /home/node/.npm

USER node
WORKDIR /tracker/frontend


FROM node AS web

# The packages first and alone: this step is kept until package-lock.json changes
COPY --chown=node:node frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/home/node/.npm,uid=1000,gid=1000 \
    npm ci --no-audit --no-fund

COPY --chown=node:node frontend/ ./
# prettier, eslint, vitest, then the production build into /tracker/static/app
RUN npm run check


# ───────────────────────────── The backend ─────────────────────────────

FROM ${PYTHON_IMAGE} AS python

# No .pyc beside mounted source, log lines at once, and /venv before the system's Python
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_ROOT_USER_ACTION=ignore \
    VIRTUAL_ENV=/venv \
    PATH=/venv/bin:$PATH

WORKDIR /app


FROM python AS deps

# The system's pip fills /venv, which has no pip of its own: nothing in the image that runs
# can install a package. Only the files named in the lock file, checked by their checksums.
COPY requirements/run.lock /tmp/run.lock
RUN --mount=type=cache,target=/root/.cache/pip \
    python -m venv --without-pip /venv \
    && pip --python /venv/bin/python install --require-hashes --no-deps --only-binary :all: -r /tmp/run.lock


FROM deps AS dev

COPY requirements/dev.lock /tmp/dev.lock
RUN --mount=type=cache,target=/root/.cache/pip \
    pip --python /venv/bin/python install --require-hashes --no-deps --only-binary :all: -r /tmp/dev.lock


FROM dev AS test

COPY pyproject.toml cli.py ./
COPY tools ./tools
COPY app ./app
COPY tests ./tests
# ruff check, ruff format --check, pytest. `cli.py` is here for its tests only: it runs on the
# host, where `gh` and `git` are.
RUN sh tools/check-api.sh && touch /checked


# ───────────────────────────── What runs ─────────────────────────────

FROM python AS runtime

RUN groupadd --system --gid 10001 tracker \
    && useradd --system --uid 10001 --gid tracker --home-dir /app --no-create-home --shell /usr/sbin/nologin tracker

COPY --from=deps /venv /venv
COPY app ./app
# Compiled here, because the user that runs it cannot write beside the source
RUN python -m compileall -q app
COPY --from=web /tracker/static/app ./static/app

# No image unless the backend passed its checks. (The web app's checks are part of `web`, which
# the line above needs.) Docker skips a stage that nothing asks for, so this asks for it.
RUN --mount=type=bind,from=test,source=/checked,target=/checked true

USER tracker
EXPOSE 8090

# Asks the tracker itself, which asks the database
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8090/api/health', timeout=4)"]

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090"]

# Last, so that a new commit does not rebuild anything above. /api/health shows it.
ARG REVISION=""
ENV TRACKER_REVISION=${REVISION}
LABEL org.opencontainers.image.title="scx findings tracker" \
      org.opencontainers.image.description="Tracker for findings about a Rust code base: a web app and an API for findings, scanner leads and pull requests, a map of how they relate, and a browser for symbols and call trees. Needs a MariaDB database." \
      org.opencontainers.image.revision=${REVISION}
