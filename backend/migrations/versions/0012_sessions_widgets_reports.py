"""sessions, one-time tokens, widget preferences, message reports, idempotency

Additive except for two constraints on existing tables:
- habit_logs gains UNIQUE (habit_id, completed_on). Duplicate rows for the
  same habit and day (possible before, through a race) are removed first,
  keeping the earliest. No distinct completion day is lost.
- water_logs gains a nullable client_request_id.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-18
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0012"
down_revision: Union[str, None] = "0011"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UUID = postgresql.UUID(as_uuid=True)


def _id() -> sa.Column:
    return sa.Column("id", UUID, primary_key=True)


def _user(**kwargs) -> sa.Column:
    return sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, **kwargs)


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column(name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)
        for name in ("created_at", "updated_at")
    ]


def upgrade() -> None:
    op.create_table(
        "auth_sessions",
        _id(),
        _user(),
        sa.Column("current_jti", sa.String(64), nullable=False),
        sa.Column("previous_jti", sa.String(64), nullable=True),
        sa.Column("rotated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("widget_token_hash", sa.String(64), nullable=True),
        *_timestamps(),
        sa.UniqueConstraint("widget_token_hash"),
    )
    op.create_index("ix_auth_sessions_user_id", "auth_sessions", ["user_id"])

    op.create_table(
        "one_time_tokens",
        _id(),
        _user(),
        sa.Column("purpose", sa.String(30), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index("ix_one_time_tokens_user_id", "one_time_tokens", ["user_id"])

    op.create_table(
        "widget_preferences",
        _id(),
        _user(),
        sa.Column("show_water", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("show_workout", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("show_sleep", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("show_insight", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("show_sensitive_insight", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("water_goal_ml", sa.Integer(), nullable=True),
        sa.Column("workout_goal_minutes", sa.Integer(), nullable=True),
        sa.Column("sleep_goal_minutes", sa.Integer(), nullable=True),
        *_timestamps(),
        sa.UniqueConstraint("user_id"),
    )

    op.create_table(
        "message_reports",
        _id(),
        _user(),
        sa.Column("message_id", UUID, sa.ForeignKey("messages.id", ondelete="CASCADE"), nullable=False),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column("details", sa.String(1000), nullable=True),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        *_timestamps(),
        sa.UniqueConstraint("user_id", "message_id", name="uq_message_reports_user_message"),
    )
    op.create_index("ix_message_reports_user_id", "message_reports", ["user_id"])
    op.create_index("ix_message_reports_message_id", "message_reports", ["message_id"])

    op.add_column("water_logs", sa.Column("client_request_id", sa.String(64), nullable=True))
    op.create_unique_constraint("uq_water_logs_user_request", "water_logs", ["user_id", "client_request_id"])

    op.execute(
        """
        DELETE FROM habit_logs WHERE id IN (
            SELECT id FROM (
                SELECT id, row_number() OVER (
                    PARTITION BY habit_id, completed_on ORDER BY logged_at, id
                ) AS n
                FROM habit_logs
            ) ranked WHERE n > 1
        )
        """
    )
    op.create_unique_constraint("uq_habit_logs_habit_day", "habit_logs", ["habit_id", "completed_on"])


def downgrade() -> None:
    op.drop_constraint("uq_habit_logs_habit_day", "habit_logs", type_="unique")
    op.drop_constraint("uq_water_logs_user_request", "water_logs", type_="unique")
    op.drop_column("water_logs", "client_request_id")
    op.drop_table("message_reports")
    op.drop_table("widget_preferences")
    op.drop_table("one_time_tokens")
    op.drop_table("auth_sessions")
