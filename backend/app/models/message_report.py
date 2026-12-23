import uuid

from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy import Uuid as UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, TimestampMixin, UUIDPrimaryKeyMixin

REPORT_REASONS = ("harmful", "inaccurate", "offensive", "privacy", "other")


class MessageReport(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """A user flagging an AI reply. The message text is referenced, not copied."""

    __tablename__ = "message_reports"
    __table_args__ = (UniqueConstraint("user_id", "message_id", name="uq_message_reports_user_message"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    message_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("messages.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reason: Mapped[str] = mapped_column(String(20), nullable=False)
    details: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="open", nullable=False)
