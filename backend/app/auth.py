"""Verify the Supabase access token sent by the web app, or a personal key
(sk_askv_...) sent by the browser extension.

New Supabase projects sign JWTs with asymmetric keys published at the JWKS
endpoint; legacy projects use an HS256 shared secret. Both are supported."""

from dataclasses import dataclass
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import get_settings
from app.services import api_keys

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


async def _user_from(token: str) -> CurrentUser:
    # Personal keys (sk_askv_...) are used by the browser extension and MCP clients.
    if token.startswith(api_keys.PREFIX):
        user_id = await api_keys.user_for_key(token)
        if user_id is None:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or revoked key")
        return CurrentUser(id=user_id, email=None)
    try:
        claims = decode_token(token)
    except jwt.PyJWTError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, f"Invalid token: {exc}") from exc
    return CurrentUser(id=claims["sub"], email=claims.get("email"))


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CurrentUser:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    return await _user_from(creds.credentials)


async def get_optional_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CurrentUser | None:
    """For endpoints guests can use too (the demo library). A bad token counts as a guest."""
    if creds is None:
        return None
    try:
        return await _user_from(creds.credentials)
    except HTTPException:
        return None
