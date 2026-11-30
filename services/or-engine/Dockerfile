# OCI index digests verified from the publisher registries on 2026-11-29.
FROM ghcr.io/astral-sh/uv:0.13.1@sha256:4a1f3666816dafadd20ceb71eac9a7d56d7ef30279f7d64048519ab901ada336 AS uv

FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    OR_CONTRACTS_PATH=/app/packages/or-contracts \
    PATH=/app/service/.venv/bin:$PATH
WORKDIR /app/service
COPY --from=uv /uv /uvx /bin/
COPY services/or-engine/pyproject.toml services/or-engine/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY services/or-engine/app ./app
COPY packages/or-contracts/schemas /app/packages/or-contracts/schemas
COPY packages/or-contracts/fixtures /app/packages/or-contracts/fixtures
RUN groupadd --system --gid 10001 orengine \
    && useradd --system --uid 10001 --gid orengine --no-create-home orengine \
    && chown -R orengine:orengine /app
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"8080\")}/health/live', timeout=2)"
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1"]
