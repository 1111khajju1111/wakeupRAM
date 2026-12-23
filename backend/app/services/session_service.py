"""
Signed-in sessions: issue, rotate, revoke.

Every refresh replaces the refresh token. Presenting an already-replaced
token outside a short grace period means it was copied, so the whole session
is revoked. The grace period covers the honest case: the server rotated but
the phone lost the response and retries.
"""
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_opaque_token,
    new_opaque_token,
)
from app.core.timeutils import as_aware_utc, utcnow
from app.models.auth_session import AuthSession
from app.models.user import User

settings = get_settings()
REUSE_GRACE = timedelta(seconds=30)


class SessionError(Exception):
    pass


def _new_expiry(now: datetime) -> datetime:
    # JWT `exp` has whole-second precision; keep the row identical to it.
    return (now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)).replace(microsecond=0)


def _tokens_for(session: AuthSession) -> tuple[str, str]:
    return (
        create_access_token(str(session.user_id), session.id),
        create_refresh_token(
            str(session.user_id), session.id, session.current_jti, as_aware_utc(session.expires_at)
        ),
    )


def open_session(db: Session, user: User) -> tuple[str, str]:
    now = utcnow()
    session = AuthSession(user_id=user.id, current_jti=uuid.uuid4().hex, expires_at=_new_expiry(now))
    db.add(session)
    db.commit()
    db.refresh(session)
    return _tokens_for(session)


def rotate(db: Session, refresh_token: str) -> tuple[uuid.UUID, str, str]:
    """Returns (user_id, access_token, refresh_token). Raises TokenPayloadError
    or SessionError."""
    claims = decode_token(refresh_token, expected_type="refresh")
    now = utcnow()
    # Row lock: two concurrent refreshes must not both see themselves as first.
    session = db.execute(
        select(AuthSession).where(AuthSession.id == uuid.UUID(claims["sid"])).with_for_update()
    ).scalar_one_or_none()
    if session is None or not is_live(session, now):
        db.rollback()
        raise SessionError("Session is no longer valid")

    user = db.get(User, session.user_id)
    if user is None or not user.is_active:
        db.rollback()
        raise SessionError("Account is not active")

    jti = claims.get("jti")
    if jti == session.current_jti:
        session.previous_jti = session.current_jti
        session.current_jti = uuid.uuid4().hex
        session.rotated_at = now
        session.expires_at = _new_expiry(now)
        db.commit()
    elif (
        jti == session.previous_jti
        and session.rotated_at is not None
        and now - as_aware_utc(session.rotated_at) <= REUSE_GRACE
    ):
        db.commit()  # release the lock; hand back the token already issued
    else:
        session.revoked_at = now
        session.widget_token_hash = None
        db.commit()
        raise SessionError("Refresh token was already used")

    db.refresh(session)
    access, refresh = _tokens_for(session)
    return session.user_id, access, refresh


def is_live(session: AuthSession, now: datetime | None = None) -> bool:
    return session.revoked_at is None and as_aware_utc(session.expires_at) > (now or utcnow())


def revoke(db: Session, session_id: uuid.UUID) -> None:
    db.execute(
        update(AuthSession)
        .where(AuthSession.id == session_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=utcnow(), widget_token_hash=None)
    )
    db.commit()


def revoke_all(db: Session, user_id: uuid.UUID, *, except_session: uuid.UUID | None = None) -> None:
    stmt = update(AuthSession).where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
    if except_session is not None:
        stmt = stmt.where(AuthSession.id != except_session)
    db.execute(stmt.values(revoked_at=utcnow(), widget_token_hash=None))
    db.commit()


def issue_widget_token(db: Session, session: AuthSession) -> str:
    token = new_opaque_token()
    session.widget_token_hash = hash_opaque_token(token)
    db.commit()
    return token


def user_for_widget_token(db: Session, token: str) -> User | None:
    session = db.execute(
        select(AuthSession).where(AuthSession.widget_token_hash == hash_opaque_token(token))
    ).scalar_one_or_none()
    if session is None or not is_live(session):
        return None
    user = db.get(User, session.user_id)
    return user if user is not None and user.is_active else None
