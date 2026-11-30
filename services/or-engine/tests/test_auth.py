from __future__ import annotations

import asyncio
import json
import threading
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast

import jwt
import pytest
from httpx import ASGITransport, AsyncClient
from starlette.types import Message, Scope

from app.auth import ServiceAuthenticator, ServiceIdentity, ServiceTokenError
from app.main import create_app
from app.settings import Settings
from app.solver import SolverCancellation

SECRET = "test-only-secret-that-is-at-least-32-bytes-long"
ISSUER = "ai-os-platform"
AUDIENCE = "or-engine"


def token(**overrides: object) -> str:
    now = datetime.now(UTC)
    claims: dict[str, object] = {
        "iss": ISSUER,
        "aud": AUDIENCE,
        "sub": "ai-os-or-adapter",
        "iat": now,
        "exp": now + timedelta(seconds=60),
        "request_id": "opaque_request_1",
    }
    claims.update(overrides)
    return jwt.encode(claims, SECRET, algorithm="HS256")


def authenticator() -> ServiceAuthenticator:
    return ServiceAuthenticator(SECRET, ISSUER, AUDIENCE)


def test_service_auth_accepts_valid_short_lived_audience_bound_jwt() -> None:
    identity = authenticator().verify(token())
    assert isinstance(identity, ServiceIdentity)
    assert identity.subject == "ai-os-or-adapter"
    assert identity.request_id == "opaque_request_1"


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": "other-service"},
        {"iss": "untrusted-issuer"},
        {"exp": datetime.now(UTC) - timedelta(seconds=5)},
        {"sub": ""},
        {"request_id": "workspace-email@example.com"},
    ],
)
def test_service_auth_rejects_invalid_audience_claims(claims: dict[str, object]) -> None:
    with pytest.raises(ServiceTokenError):
        authenticator().verify(token(**claims))


def test_service_auth_rejects_wrong_signature_and_missing_or_malformed_token() -> None:
    with pytest.raises(ServiceTokenError):
        authenticator().verify(
            jwt.encode({"aud": AUDIENCE}, "another-secret-that-is-long-enough", algorithm="HS256")
        )
    with pytest.raises(ServiceTokenError):
        authenticator().verify("")


def test_auth_configuration_fails_closed_without_a_minimum_length_secret() -> None:
    with pytest.raises(ValueError):
        ServiceAuthenticator("too-short", ISSUER, AUDIENCE)


def test_environment_settings_fail_closed_when_secret_is_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("OR_ENGINE_HMAC_SECRET", raising=False)
    with pytest.raises(ValueError):
        Settings.from_env()


@pytest.mark.anyio
async def test_health_is_safe_and_solve_rejects_anonymous_calls() -> None:
    settings = Settings(
        service_hmac_secret=SECRET, service_issuer=ISSUER, service_audience=AUDIENCE
    )
    app = create_app(settings)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get("/health/live")).json() == {"status": "ok"}
        assert (await client.get("/health/ready")).json() == {"status": "ready"}
        response = await client.post("/v1/solve", json={})
        assert response.status_code == 401
        assert "secret" not in response.text.lower()


@pytest.mark.anyio
async def test_authenticated_solve_uses_contract_and_returns_structured_status() -> None:
    root = Path(__file__).resolve().parents[3]
    fixture = root / "packages" / "or-contracts" / "fixtures" / "solve-request.valid.json"
    request_body = json.loads(fixture.read_text(encoding="utf-8"))
    settings = Settings(
        service_hmac_secret=SECRET, service_issuer=ISSUER, service_audience=AUDIENCE
    )
    app = create_app(settings)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(
            "/v1/solve",
            json=request_body,
            headers={"Authorization": f"Bearer {token(request_id=request_body['request_id'])}"},
        )
    assert response.status_code == 200
    assert response.json()["schema_version"] == "or.solver-response.v1"
    assert response.json()["status"] == "UNBOUNDED"
    assert "solution" not in response.json()


@pytest.mark.anyio
async def test_oversized_request_is_rejected_before_body_accumulation() -> None:
    settings = Settings(
        service_hmac_secret=SECRET,
        service_issuer=ISSUER,
        service_audience=AUDIENCE,
        max_body_bytes=8,
    )
    app = create_app(settings)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(
            "/v1/solve",
            content=b"{" + (b" " * 20),
            headers={
                "Authorization": f"Bearer {token()}",
                "Content-Length": "21",
            },
        )
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_INPUT"


@pytest.mark.anyio
@pytest.mark.parametrize("body", [b"[]", b'{"a":1,"a":2}', b'{"x":NaN}', b'{"limits":null}'])
async def test_non_object_duplicate_and_nonstandard_json_are_rejected(body: bytes) -> None:
    settings = Settings(
        service_hmac_secret=SECRET, service_issuer=ISSUER, service_audience=AUDIENCE
    )
    app = create_app(settings)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(
            "/v1/solve",
            content=body,
            headers={"Authorization": f"Bearer {token()}", "Content-Type": "application/json"},
        )
    assert response.status_code == 400
    assert response.json()["schema_version"] == "or.service-error.v1"
    assert response.json()["code"] == "INVALID_INPUT"


@pytest.mark.anyio
async def test_admission_rejects_bursts_before_body_parse_and_disconnect_cancels_solver() -> None:
    root = Path(__file__).resolve().parents[3]
    fixture = root / "packages" / "or-contracts" / "fixtures" / "solve-request.valid.json"
    request_body = json.loads(fixture.read_text(encoding="utf-8"))
    body = json.dumps(request_body).encode("utf-8")

    class ControlledSolver:
        def __init__(self) -> None:
            self.started = threading.Event()
            self.cancelled = threading.Event()
            self.finished = threading.Event()
            self._lock = threading.Lock()
            self.calls = 0

        def solve(
            self,
            request: dict[str, object],
            cancellation: SolverCancellation | None = None,
        ) -> dict[str, object]:
            with self._lock:
                self.calls += 1
                call = self.calls
            if call == 1:
                self.started.set()
                assert cancellation is not None
                while not cancellation.cancelled:
                    time.sleep(0.005)
                self.cancelled.set()
                self.finished.set()
                status = "CANCELLED"
            else:
                self.finished.set()
                status = "UNBOUNDED"
            return {
                "schema_version": "or.solver-response.v1",
                "request_id": request["request_id"],
                "model_key": request["model"]["key"],  # type: ignore[index]
                "model_version": request["model"]["version"],  # type: ignore[index]
                "status": status,
                "duration_ms": 0,
            }

    controlled_solver = ControlledSolver()
    settings = Settings(
        service_hmac_secret=SECRET, service_issuer=ISSUER, service_audience=AUDIENCE
    )
    app = create_app(settings, solver_instance=controlled_solver)
    sent: list[Message] = []
    receive_count = 0

    async def receive() -> Message:
        nonlocal receive_count
        receive_count += 1
        if receive_count == 1:
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        sent.append(message)

    scope: Scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/v1/solve",
        "raw_path": b"/v1/solve",
        "query_string": b"",
        "root_path": "",
        "headers": [
            (b"authorization", f"Bearer {token(request_id='request_01')}".encode()),
            (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode()),
        ],
        "client": ("127.0.0.1", 12000),
        "server": ("127.0.0.1", 8080),
    }
    request_task = asyncio.create_task(app(scope, receive, send))
    assert await asyncio.to_thread(controlled_solver.started.wait, 2)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        overloaded = await client.post(
            "/v1/solve",
            content=b"this body would fail JSON parsing",
            headers={"Authorization": f"Bearer {token(request_id='request_02')}"},
        )
    assert overloaded.status_code == 429
    assert overloaded.json()["code"] == "QUOTA_EXCEEDED"
    await asyncio.wait_for(request_task, timeout=2)
    assert controlled_solver.cancelled.is_set()
    assert controlled_solver.finished.is_set()
    first_response = json.loads(
        b"".join(
            cast(bytes, message.get("body", b""))
            for message in sent
            if message["type"] == "http.response.body"
        )
    )
    assert first_response["status"] == "CANCELLED"

    request_body["request_id"] = "request_03"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        admitted = await client.post(
            "/v1/solve",
            json=request_body,
            headers={"Authorization": f"Bearer {token(request_id='request_03')}"},
        )
    assert admitted.status_code == 200
    assert controlled_solver.calls == 2


@pytest.mark.anyio
async def test_v1_solve_accepts_portfolio_mip_and_mcda_wsm() -> None:
    from app.contracts import load_contract_validator

    root = Path(__file__).resolve().parents[3]
    contracts = root / "packages" / "or-contracts"
    validator = load_contract_validator(contracts)
    fixtures = contracts / "fixtures"

    settings = Settings(
        service_hmac_secret=SECRET, service_issuer=ISSUER, service_audience=AUDIENCE
    )
    app = create_app(settings)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for fixture_name, model_key, request_id in [
            ("portfolio-mip.valid.json", "portfolio_mip_default", "req_mip_http_01"),
            ("mcda-wsm.valid.json", "mcda_wsm_default", "req_wsm_http_01"),
        ]:
            spec = json.loads((fixtures / fixture_name).read_text(encoding="utf-8"))
            spec["scenarios"] = []
            spec_digest = validator.problem_spec_digest(spec)
            assumptions = [item["id"] for item in spec["assumptions"]]
            req = {
                "schema_version": "or.solve-request.v1",
                "request_id": request_id,
                "spec_digest": spec_digest,
                "model": {
                    "key": model_key,
                    "version": "1.0.0",
                    "solver_profile_digest": "sha256:" + ("b" * 64),
                },
                "limits": {
                    "deadline_ms": 5000,
                    "max_variables": 50,
                    "max_constraints": 100,
                    "max_magnitude": 1_000_000_000.0,
                    "seed": 42,
                },
                "confirmation": {
                    "digest": validator.confirmation_digest(
                        {
                            "spec_digest": spec_digest,
                            "spec_version": 1,
                            "model_key": model_key,
                            "model_version": "1.0.0",
                            "assumption_ids": assumptions,
                            "scenario_ids": [],
                        }
                    ),
                    "spec_version": 1,
                    "assumption_ids": assumptions,
                    "scenario_ids": [],
                },
                "problem_spec": spec,
            }
            response = await client.post(
                "/v1/solve",
                json=req,
                headers={"Authorization": f"Bearer {token(request_id=request_id)}"},
            )
            assert response.status_code == 200, response.text
            assert response.json()["model_key"] == model_key


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"
