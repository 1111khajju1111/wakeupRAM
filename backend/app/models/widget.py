import uuid

from sqlalchemy import Boolean, ForeignKey, Integer
from sqlalchemy import Uuid as UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class WidgetPreference(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """What the user allows on the home screen, where anyone holding the phone
    can read it, plus the daily targets the Health widget measures against.
    Targets are null until the user sets them; none is ever assumed."""

    __tablename__ = "widget_preferences"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    show_water: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    show_workout: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    show_sleep: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Off until the user opts in.
    show_insight: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Smoking patterns and conversation-derived patterns; separate opt-in.
    show_sensitive_insight: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    water_goal_ml: Mapped[int | None] = mapped_column(Integer, nullable=True)
    workout_goal_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sleep_goal_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
