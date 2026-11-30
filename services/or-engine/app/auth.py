from __future__ import annotations

import re
from dataclasses import dataclass

import jwt


class ServiceTokenError(ValueError):
    """Raised for any invalid service token without exposing verification details."""


@dataclass(frozen=True, slots=True)
class ServiceIdentity:
    subject: str
    request_id: str


class ServiceAuthenticator:
    def __init__(self, secret: str, issuer: str, audience: str) -> None:
        encoded = secret.encode("utf-8")
        if not 32 <= len(encoded) <= 4096:
            raise ValueError("service HMAC secret length is invalid")
        if not issuer or not audience:
            raise ValueError("service JWT issuer and audience are required")
        self._secret = secret
        self._issuer = issuer
        self._audience = audience

    def verify(self, token: str) -> ServiceIdentity:
        if not token or len(token) > 8192:
            raise ServiceTokenError("invalid service token")
        try:
            claims = jwt.decode(
                token,
                self._secret,
                algorithms=["HS256"],
                issuer=self._issuer,
                audience=self._audience,
                options={"require": ["iss", "aud", "sub", "exp", "iat", "request_id"]},
                leeway=0,
            )
        except (jwt.PyJWTError, TypeError, ValueError) as exc:
            raise ServiceTokenError("invalid service token") from exc
        subject = claims.get("sub")
        request_id = claims.get("request_id")
        if not isinstance(subject, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", subject):
            raise ServiceTokenError("invalid service token")
        if not isinstance(request_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", request_id):
            raise ServiceTokenError("invalid service token")
        if claims.get("exp", 0) - claims.get("iat", 0) > 120:
            raise ServiceTokenError("invalid service token")
        return ServiceIdentity(subject=subject, request_id=request_id)
