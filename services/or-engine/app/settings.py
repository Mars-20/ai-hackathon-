from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Settings:
    service_hmac_secret: str
    service_issuer: str = "ai-os-platform"
    service_audience: str = "or-engine"
    max_body_bytes: int = 1_048_576
    max_deadline_ms: int = 20_000
    max_variables: int = 500
    max_constraints: int = 1_000
    max_magnitude: float = 1e12

    @classmethod
    def from_env(cls) -> Settings:
        secret = os.environ.get("OR_ENGINE_HMAC_SECRET", "")
        if len(secret.encode("utf-8")) < 32 or len(secret.encode("utf-8")) > 4096:
            raise ValueError("OR_ENGINE_HMAC_SECRET must contain 32 to 4096 bytes")
        return cls(
            service_hmac_secret=secret,
            service_issuer=os.environ.get("OR_ENGINE_JWT_ISSUER", "ai-os-platform"),
            service_audience=os.environ.get("OR_ENGINE_JWT_AUDIENCE", "or-engine"),
        )
