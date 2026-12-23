# OR Engine service

Stateless FastAPI service for the versioned OR solve contract. The `HighsSolver` dispatches the continuous `allocation_lp`, `portfolio_mip`, and `mcda_wsm` model families to their family-specific solver modules. Portfolio MIP and WSM are covered by service-level authenticated golden tests as well as contract tests. The web/API feature flags remain opt-in per family; the solver service itself is private and requires a short-lived platform-signed token.

## Local run

Use Python 3.12 and [uv](https://docs.astral.sh/uv/):

```powershell
uv sync --locked --group dev
$env:OR_ENGINE_HMAC_SECRET = '<at least 32 random bytes>'
uv run uvicorn app.main:app --host 127.0.0.1 --port 8080
```

The issuer and audience default to `ai-os-platform` and `or-engine`; configure them with `OR_ENGINE_JWT_ISSUER` and `OR_ENGINE_JWT_AUDIENCE`. Tokens use HS256, require `iss`, `aud`, `sub`, `iat`, `exp`, and opaque `request_id`, and must be short-lived. Secrets are read only from environment and are never logged.

## Container

Build from the repository root so the shared schemas and fixtures remain the single contract source:

```sh
docker build -f services/or-engine/Dockerfile -t ai-os-or-engine .
```

The supplied `compose.yaml` runs one worker with 512 MiB memory, one CPU, a 64-process cap, read-only root filesystem, dropped Linux capabilities, and no-new-privileges. The application streams requests with a 1 MiB cap, limits models to 500 variables and 1,000 constraints, limits solver time to 20 seconds, and allows one concurrent solve. A client disconnect calls HiGHS' interrupt API; process termination remains bounded by the solver deadline. Liveness and readiness endpoints return constant, non-sensitive bodies.

## Contract and solver details

The service loads JSON Schemas and the unit registry from `packages/or-contracts`; it does not maintain a second unit table. It calculates RFC 8785 JCS SHA-256 spec and confirmation digests. HiGHS runs with one thread, bounded time, and a request seed. Missing LP variable bounds remain unbounded in the respective direction. No database, queue, workspace identity, or PII is retained. Exact Python and dependency versions are pinned in `uv.lock`.

The Dockerfile pins OCI image-index digests as well as descriptive tags. The digests were verified on 2026-11-29 from the publisher registries using authenticated `HEAD /v2/<repository>/manifests/<tag>` requests with `Accept: application/vnd.oci.image.index.v1+json`: `registry-1.docker.io/library/python:3.12-slim-bookworm` and `ghcr.io/v2/astral-sh/uv:0.13.1`. Docker is not present in the implementation environment, so the actual image build remains unverified.
