from __future__ import annotations

import asyncio
import json
import os
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Protocol

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool

from app.auth import ServiceAuthenticator, ServiceIdentity, ServiceTokenError
from app.contracts import ContractError, ContractValidator
from app.settings import Settings
from app.solver import HighsSolver, SolverCancellation, SolverError

SUPPORTED_MODELS = {
    ("allocation_lp", "allocation_lp_default", "1.0.0"),
    ("portfolio_mip", "portfolio_mip_default", "1.0.0"),
    ("mcda_wsm", "mcda_wsm_default", "1.0.0"),
}


def _model_dimensions(family: str, model: dict[str, Any]) -> tuple[int, int]:
    if family == "allocation_lp":
        return len(model["variables"]), len(model["constraints"])
    if family == "portfolio_mip":
        return len(model["alternatives"]), len(model["resource_constraints"])
    return len(model["alternatives"]), len(model["criteria"])


class SolverProtocol(Protocol):
    def solve(
        self, request: dict[str, Any], cancellation: SolverCancellation | None = None
    ) -> dict[str, Any]: ...


class ServiceAdmissionError(ValueError):
    def __init__(self, request_id: str) -> None:
        self.request_id = request_id
        super().__init__("service is at capacity")


bearer = HTTPBearer(auto_error=False)


def _contracts_path() -> Path:
    configured = os.environ.get("OR_CONTRACTS_PATH")
    return (
        Path(configured)
        if configured
        else Path(__file__).resolve().parents[3] / "packages" / "or-contracts"
    )


def _error(
    request_id: str, code: str, status: int, retryable: bool, path: str | None = None
) -> JSONResponse:
    body: dict[str, Any] = {
        "schema_version": "or.service-error.v1",
        "request_id": request_id,
        "code": code,
        "http_status": status,
        "retryable": retryable,
    }
    if path:
        safe = "".join(
            char
            for char in path.replace("/", ".").strip(".")
            if (char.isascii() and char.isalnum()) or char in "_.[]-"
        )
        if safe:
            body["field_path"] = safe[:160]
    return JSONResponse(body, status_code=status)


def _reject_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def _reject_json_constant(_: str) -> None:
    raise ValueError("non-standard JSON constant")


def create_app(
    settings: Settings | None = None,
    contract_root: Path | None = None,
    solver_instance: SolverProtocol | None = None,
) -> FastAPI:
    resolved_settings = settings or Settings.from_env()
    authenticator = ServiceAuthenticator(
        resolved_settings.service_hmac_secret,
        resolved_settings.service_issuer,
        resolved_settings.service_audience,
    )
    validator = ContractValidator(contract_root or _contracts_path())
    solver: SolverProtocol = solver_instance or HighsSolver(
        max_deadline_ms=resolved_settings.max_deadline_ms
    )
    admission_lock = asyncio.Lock()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield

    app = FastAPI(
        title="OR Engine",
        version="1.0.0",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.state.ready = True

    async def require_service_token(
        credentials: HTTPAuthorizationCredentials | None = Depends(bearer),  # noqa: B008
    ) -> AsyncIterator[ServiceIdentity]:
        if credentials is None or credentials.scheme.lower() != "bearer":
            raise ServiceTokenError("invalid service token")
        identity = authenticator.verify(credentials.credentials)
        if admission_lock.locked():
            raise ServiceAdmissionError(identity.request_id)
        await admission_lock.acquire()
        try:
            yield identity
        finally:
            admission_lock.release()

    @app.exception_handler(ServiceTokenError)
    async def handle_auth_error(request: Request, _: ServiceTokenError) -> JSONResponse:
        return _error(f"auth_{secrets.token_urlsafe(16)}", "UNAUTHENTICATED", 401, False)

    @app.exception_handler(ServiceAdmissionError)
    async def handle_admission_error(request: Request, exc: ServiceAdmissionError) -> JSONResponse:
        return _error(exc.request_id, "QUOTA_EXCEEDED", 429, True)

    @app.get("/health/live")
    async def live() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/health/ready")
    async def ready() -> JSONResponse:
        if not getattr(app.state, "ready", False):
            return JSONResponse({"status": "not_ready"}, status_code=503)
        return JSONResponse({"status": "ready"})

    @app.post("/v1/solve")
    async def solve(
        request: Request,
        identity: ServiceIdentity = Depends(require_service_token),  # noqa: B008
    ) -> JSONResponse:
        content_length = request.headers.get("content-length")
        if content_length and (
            not content_length.isdigit() or int(content_length) > resolved_settings.max_body_bytes
        ):
            return _error(identity.request_id, "INVALID_INPUT", 400, False)
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > resolved_settings.max_body_bytes:
                return _error(identity.request_id, "INVALID_INPUT", 400, False)
            body.extend(chunk)
        try:
            payload = json.loads(
                body,
                object_pairs_hook=_reject_duplicate_keys,
                parse_constant=_reject_json_constant,
            )
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError, RecursionError):
            return _error(identity.request_id, "INVALID_INPUT", 400, False)
        if not isinstance(payload, dict):
            return _error(identity.request_id, "INVALID_INPUT", 400, False)
        try:
            validator.validate_solve_request(payload, resolved_settings.max_magnitude)
        except ContractError as exc:
            return _error(identity.request_id, "INVALID_INPUT", 400, False, exc.path)
        request_magnitude = min(resolved_settings.max_magnitude, payload["limits"]["max_magnitude"])
        try:
            validator.validate_solve_request(payload, request_magnitude)
        except ContractError as exc:
            return _error(identity.request_id, "INVALID_INPUT", 400, False, exc.path)
        if payload["request_id"] != identity.request_id:
            return _error(identity.request_id, "CONFLICT", 409, False, "request_id")
        family = payload["problem_spec"]["family"]
        if (family, payload["model"]["key"], payload["model"]["version"]) not in SUPPORTED_MODELS:
            return _error(identity.request_id, "UNSUPPORTED_MODEL", 400, False, "model")
        if payload["limits"]["deadline_ms"] > resolved_settings.max_deadline_ms:
            return _error(identity.request_id, "INVALID_INPUT", 400, False, "limits.deadline_ms")
        if (
            payload["limits"]["max_variables"] > resolved_settings.max_variables
            or payload["limits"]["max_constraints"] > resolved_settings.max_constraints
        ):
            return _error(identity.request_id, "INVALID_INPUT", 400, False, "limits")
        var_count, con_count = _model_dimensions(family, payload["problem_spec"]["model"])
        if (
            var_count > payload["limits"]["max_variables"]
            or con_count > payload["limits"]["max_constraints"]
        ):
            return _error(identity.request_id, "INVALID_INPUT", 400, False, "limits")
        cancellation = SolverCancellation()
        solver_task = asyncio.create_task(run_in_threadpool(solver.solve, payload, cancellation))
        try:
            while not solver_task.done():
                try:
                    await asyncio.wait_for(asyncio.shield(solver_task), timeout=0.05)
                except TimeoutError:
                    if await request.is_disconnected():
                        cancellation.cancel()
            result = await solver_task
            validator.validate_solver_response(result, resolved_settings.max_magnitude)
            return JSONResponse(result)
        except SolverError as exc:
            code = "DEADLINE_EXCEEDED" if "deadline" in str(exc) else "UNSUPPORTED_MODEL"
            status = 504 if code == "DEADLINE_EXCEEDED" else 400
            return _error(identity.request_id, code, status, code == "DEADLINE_EXCEEDED")
        except Exception:
            return _error(identity.request_id, "INTERNAL_ERROR", 500, True)
        except asyncio.CancelledError:
            cancellation.cancel()
            await asyncio.shield(solver_task)
            raise

    return app


app = create_app()
