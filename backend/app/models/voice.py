import uuid

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy import Uuid as UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class VoiceSettings(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """How Ram listens and speaks. The voice profile, contacts and nicknames
    are not here: they stay on the phone."""

    __tablename__ = "voice_settings"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    speech_language: Mapped[str] = mapped_column(String(10), default="mixed", nullable=False)  # en | te | mixed
    reply_language: Mapped[str] = mapped_column(String(10), default="auto", nullable=False)  # auto | en | te | mixed
    speaking_speed: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    speaking_volume: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    music_app: Mapped[str | None] = mapped_column(String(60), nullable=True)
    favourite_playlist: Mapped[str | None] = mapped_column(String(120), nullable=True)
    weather_place: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Off until the user agrees that command audio leaves the phone.
    online_recognition: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Off until chosen: nicknames name the people in someone's life.
    backup_nicknames: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    history_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    history_days: Mapped[int] = mapped_column(Integer, default=30, nullable=False)


class VoiceCommand(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """What Ram did, for the user to look back on. Holds the kind of action
    and its result, never the words, the contact or the message."""

    __tablename__ = "voice_commands"
    __table_args__ = (Index("ix_voice_commands_user_created", "user_id", "created_at"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    intent: Mapped[str] = mapped_column(String(40), nullable=False)
    risk: Mapped[str] = mapped_column(String(10), nullable=False)
    outcome: Mapped[str] = mapped_column(String(20), nullable=False)
    source: Mapped[str] = mapped_column(String(10), nullable=False)
    speaker: Mapped[str] = mapped_column(String(20), nullable=False)


class VoiceNickname(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Backup of what the user calls people and apps, so a new phone knows
    them. A name as it stands in the phone's contacts, never a number."""

    __tablename__ = "voice_nicknames"
    __table_args__ = (UniqueConstraint("user_id", "kind", "nickname"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(10), nullable=False)  # contact | app
    nickname: Mapped[str] = mapped_column(String(80), nullable=False)
    target: Mapped[str] = mapped_column(String(120), nullable=False)
