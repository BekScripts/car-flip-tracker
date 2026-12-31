FROM ghcr.io/astral-sh/uv:0.14.0 AS uv

FROM python:3.14.11-slim AS base
COPY --from=uv /uv /usr/local/bin/uv
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH="/opt/venv/bin:$PATH"
RUN useradd --create-home --uid 10001 app
# Where the volume with photos and PDFs goes. A new, empty volume takes over the owner of this folder.
RUN install -d -o app -g app -m 0755 /var/lib/car-flip-tracker/files
WORKDIR /app
COPY pyproject.toml uv.lock ./

# Development image: includes test and lint tools; source is bind-mounted by docker-compose.dev.yml.
FROM base AS dev
RUN uv sync --frozen
COPY . .
# The bind-mounted source is not writable by this user, so skip tool caches.
ENV PYTEST_ADDOPTS="-p no:cacheprovider" RUFF_NO_CACHE=true
USER app
CMD ["sh", "-c", "alembic upgrade head && { timeout 10 python -m app.cli clean-files || true; } && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload"]

FROM base AS prod
RUN uv sync --frozen --no-dev
COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app
USER app
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"]
# A failed migration stops the start. A failed or slow cleanup does not.
# Always one process, without --workers: app/photos.py counts on it to convert one photo at a time.
CMD ["sh", "-c", "alembic upgrade head && { timeout 10 python -m app.cli clean-files || true; } && exec uvicorn app.main:app --host 0.0.0.0 --port 8000"]
