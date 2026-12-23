import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy import Uuid as UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class AuthSession(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """One signed-in device. Refresh tokens rotate within a session; revoking
    the row signs that device (and its home-screen widgets) out at once."""

    __tablename__ = "auth_sessions"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    current_jti: Mapped[str] = mapped_column(String(64), nullable=False)
    # Kept so a retried refresh (lost response, two tabs) within a short grace
    # period is not mistaken for token theft.
    previous_jti: Mapped[str | None] = mapped_column(String(64), nullable=True)
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # SHA-256 of the limited credential used by Android home-screen widgets.
    # It only opens /api/v1/widgets/* and dies with the session.
    widget_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True)


class OneTimeToken(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Emailed link token. `purpose`: verify_email | reset_password | delete_account."""

    __tablename__ = "one_time_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    purpose: Mapped[str] = mapped_column(String(30), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
