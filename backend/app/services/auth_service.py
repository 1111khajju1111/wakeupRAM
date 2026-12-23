"""
Accounts: registration, sign-in, emailed links, password changes, deletion.
Route handlers stay thin and delegate here.
"""
import uuid
from datetime import timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import (
    DUMMY_PASSWORD_HASH,
    hash_opaque_token,
    hash_password,
    new_opaque_token,
    verify_password,
)
from app.core.timeutils import as_aware_utc, utcnow
from app.models.audit_log import AuditLog
from app.models.auth_session import OneTimeToken
from app.models.profile import Profile
from app.models.user import User
from app.services import email_service, session_service

settings = get_settings()

TOKEN_LIFETIMES = {
    "verify_email": lambda: timedelta(hours=settings.EMAIL_VERIFICATION_EXPIRE_HOURS),
    "reset_password": lambda: timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES),
    "delete_account": lambda: timedelta(minutes=settings.ACCOUNT_DELETION_EXPIRE_MINUTES),
}

# purpose -> (frontend path, subject, body before the link)
EMAIL_COPY = {
    "verify_email": (
        "/verify-email",
        "Confirm your email for Wake Up Ram",
        "Open this link to confirm your email address:",
    ),
    "reset_password": (
        "/reset-password",
        "Reset your Wake Up Ram password",
        "Open this link to choose a new password. If you didn't ask for this, ignore this email; "
        "your password hasn't changed:",
    ),
    "delete_account": (
        "/delete-account",
        "Confirm deleting your Wake Up Ram account",
        "Open this link to permanently delete your account and data. If you didn't ask for this, "
        "ignore this email and nothing will be deleted:",
    ),
}


class AuthError(Exception):
    """An auth failure the API layer turns into a 401/403/409."""


class InvalidTokenError(Exception):
    """Emailed link is unknown, expired or already used."""


def _normalize(email: str) -> str:
    return email.strip().lower()


def find_by_email(db: Session, email: str) -> User | None:
    return db.execute(
        select(User).where(func.lower(User.email) == _normalize(email)).order_by(User.created_at)
    ).scalars().first()


def register_user(db: Session, email: str, password: str) -> User:
    if find_by_email(db, email) is not None:
        raise AuthError("An account with this email already exists.")

    user = User(email=_normalize(email), hashed_password=hash_password(password))
    db.add(user)
    try:
        db.flush()
        # Every user gets a profile row immediately, so no downstream code has
        # to handle "user with no profile".
        db.add(Profile(user_id=user.id))
        db.commit()
    except IntegrityError as exc:  # lost a race with an identical sign-up
        db.rollback()
        raise AuthError("An account with this email already exists.") from exc
    db.refresh(user)
    return user


def authenticate_user(db: Session, email: str, password: str) -> User:
    user = find_by_email(db, email)
    if not verify_password(password, user.hashed_password if user else DUMMY_PASSWORD_HASH) or user is None:
        raise AuthError("Incorrect email or password.")
    if not user.is_active:
        raise AuthError("This account has been deactivated.")
    return user


# ---- Emailed links ----


def create_link_email(db: Session, user: User, purpose: str) -> tuple[str, str, str]:
    """Issues a one-time token (voiding earlier ones for the same purpose) and
    returns (to, subject, text)."""
    now = utcnow()
    db.execute(
        update(OneTimeToken)
        .where(
            OneTimeToken.user_id == user.id, OneTimeToken.purpose == purpose, OneTimeToken.used_at.is_(None)
        )
        .values(used_at=now)
    )
    token = new_opaque_token()
    lifetime = TOKEN_LIFETIMES[purpose]()
    db.add(
        OneTimeToken(
            user_id=user.id, purpose=purpose, token_hash=hash_opaque_token(token), expires_at=now + lifetime
        )
    )
    db.commit()

    path, subject, body = EMAIL_COPY[purpose]
    minutes = int(lifetime.total_seconds() // 60)
    valid_for = f"{minutes // 60} hours" if minutes > 60 else f"{minutes} minutes"
    return user.email, subject, f"{body}\n\n{email_service.build_link(path, token)}\n\nThe link works once, for {valid_for}."


def consume_token(db: Session, token: str, purpose: str) -> User:
    now = utcnow()
    row = db.execute(
        select(OneTimeToken)
        .where(OneTimeToken.token_hash == hash_opaque_token(token), OneTimeToken.purpose == purpose)
        .with_for_update()
    ).scalar_one_or_none()
    if row is None or row.used_at is not None or as_aware_utc(row.expires_at) <= now:
        db.rollback()
        raise InvalidTokenError("This link is invalid or has expired.")
    user = db.get(User, row.user_id)
    if user is None:
        db.rollback()
        raise InvalidTokenError("This link is invalid or has expired.")
    row.used_at = now
    db.commit()
    return user


def verify_email(db: Session, token: str) -> User:
    user = consume_token(db, token, "verify_email")
    user.is_verified = True
    db.commit()
    return user


def reset_password(db: Session, token: str, new_password: str) -> User:
    user = consume_token(db, token, "reset_password")
    user.hashed_password = hash_password(new_password)
    # Receiving the link proves control of the mailbox.
    user.is_verified = True
    db.commit()
    session_service.revoke_all(db, user.id)
    return user


def change_password(
    db: Session, user: User, current_password: str, new_password: str, session_id: uuid.UUID
) -> None:
    if not verify_password(current_password, user.hashed_password):
        raise AuthError("Current password is incorrect.")
    user.hashed_password = hash_password(new_password)
    db.commit()
    session_service.revoke_all(db, user.id, except_session=session_id)


# ---- Deletion ----


def delete_account(db: Session, user: User) -> None:
    """Erases the account. Every user-owned table references users.id with
    ON DELETE CASCADE, so one statement removes all of it atomically. Audit
    rows survive without any link to the person: user_id becomes NULL through
    the foreign key and the IP address is cleared here."""
    user_id = user.id
    db.execute(
        update(AuditLog).where(AuditLog.user_id == user_id).values(ip_address=None, event_metadata={})
    )
    db.expunge(user)
    db.execute(delete(User).where(User.id == user_id))
    db.commit()
