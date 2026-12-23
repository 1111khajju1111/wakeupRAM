"""
Security primitives: password hashing, JWTs and opaque one-time tokens.

- Passwords: bcrypt. Hashes created by earlier releases (passlib/bcrypt,
  "$2b$") verify unchanged.
- Access tokens are short-lived and carry the session id (`sid`), so revoking
  a session also kills its outstanding access tokens.
- Refresh tokens carry `sid` + `jti`; rotation lives in session_service.
- Emailed and widget tokens are random strings; only their SHA-256 is stored.
"""
import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt

from app.core.config import get_settings

settings = get_settings()

# bcrypt only reads 72 bytes. Truncating explicitly matches what stored
# hashes were created with and what newer bcrypt releases require.
_BCRYPT_MAX_BYTES = 72


def _password_bytes(plain_password: str) -> bytes:
    return plain_password.encode("utf-8")[:_BCRYPT_MAX_BYTES]


def hash_password(plain_password: str) -> str:
    return bcrypt.hashpw(_password_bytes(plain_password), bcrypt.gensalt()).decode("ascii")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(_password_bytes(plain_password), hashed_password.encode("ascii"))
    except ValueError:
        return False


# Verified against when the email is unknown, so "no such user" and "wrong
# password" take the same time.
DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(16))


def create_access_token(subject: str, session_id: uuid.UUID) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    claims = {"sub": subject, "type": "access", "sid": str(session_id), "exp": expire}
    return jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(subject: str, session_id: uuid.UUID, jti: str, expires_at: datetime) -> str:
    claims = {"sub": subject, "type": "refresh", "sid": str(session_id), "jti": jti, "exp": expires_at}
    return jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


class TokenPayloadError(Exception):
    pass


def decode_token(token: str, expected_type: str = "access") -> dict[str, Any]:
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise TokenPayloadError("Invalid or expired token") from exc

    if payload.get("type") != expected_type:
        raise TokenPayloadError(f"Expected a {expected_type} token")
    try:
        uuid.UUID(payload["sub"])
        uuid.UUID(payload["sid"])
    except (KeyError, ValueError, TypeError) as exc:
        raise TokenPayloadError("Malformed token") from exc
    return payload


def new_opaque_token() -> str:
    return secrets.token_urlsafe(32)


def hash_opaque_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
