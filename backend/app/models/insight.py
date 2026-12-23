import uuid
from datetime import date

from sqlalchemy import Boolean, Date, ForeignKey, String, UniqueConstraint
from sqlalchemy import Uuid as UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class InsightEvent(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """One suggestion shown on one day, and what came of it. This is how Ram
    learns which suggestions are worth repeating; the text isn't stored."""

    __tablename__ = "insight_events"
    __table_args__ = (UniqueConstraint("user_id", "key", "shown_on"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    key: Mapped[str] = mapped_column(String(80), nullable=False)  # habit:<id> | pattern:<memory id>
    shown_on: Mapped[date] = mapped_column(Date, nullable=False)  # the user's local day
    # Whether the habit it was about got done that day. Null: not known yet,
    # or the suggestion isn't about something that is logged.
    followed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # The user's own answer, which counts for more than anything inferred.
    helpful: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
