"""Verify the Supabase access token sent by the browser.

New Supabase projects sign JWTs with asymmetric keys published at the JWKS
endpoint; legacy projects use an HS256 shared secret. Both are supported."""

from dataclasses import dataclass
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import get_settings

_bearer = HTTPBearer(auto_error=False)


@dataclass
class CurrentUser:
    id: str
    email: str | None


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    url = get_settings().supabase_url.rstrip("/") + "/auth/v1/.well-known/jwks.json"
    return jwt.PyJWKClient(url, cache_keys=True, lifespan=3600)


def decode_token(token: str) -> dict:
    settings = get_settings()
    header = jwt.get_unverified_header(token)
    alg = header.get("alg", "")
    options = {"require": ["exp", "sub"]}
    if alg == "HS256":
        if not settings.supabase_jwt_secret:
            raise jwt.InvalidTokenError("HS256 token but SUPABASE_JWT_SECRET is not set")
        return jwt.decode(
            token, settings.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated", options=options
        )
    key = _jwks_client().get_signing_key_from_jwt(token)
    return jwt.decode(token, key.key, algorithms=["ES256", "RS256"], audience="authenticated", options=options)


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CurrentUser:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    try:
        claims = decode_token(creds.credentials)
    except jwt.PyJWTError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, f"Invalid token: {exc}") from exc
    return CurrentUser(id=claims["sub"], email=claims.get("email"))


async def get_writable_user(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    """Like get_current_user, but rejects the shared test account for changes that would affect
    everyone using it (adding/deleting videos, API keys). It can still ask questions."""
    demo = get_settings().demo_account_email.strip().lower()
    if demo and (user.email or "").lower() == demo:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail={
                "code": "demo_read_only",
                "message": "The test account is read-only. Sign up with your own email to add videos.",
            },
        )
    return user
