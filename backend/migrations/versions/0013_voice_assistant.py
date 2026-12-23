"""voice assistant settings and command history

Only adds two tables; no existing table changes.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-18
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0013"
down_revision: Union[str, None] = "0012"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UUID = postgresql.UUID(as_uuid=True)


def _owned() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        *(
            sa.Column(name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)
            for name in ("created_at", "updated_at")
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "voice_settings",
        *_owned(),
        sa.Column("speech_language", sa.String(10), nullable=False, server_default="mixed"),
        sa.Column("reply_language", sa.String(10), nullable=False, server_default="auto"),
        sa.Column("speaking_speed", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("speaking_volume", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("music_app", sa.String(60), nullable=True),
        sa.Column("weather_place", sa.String(120), nullable=True),
        sa.Column("online_recognition", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("history_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("history_days", sa.Integer(), nullable=False, server_default="30"),
        sa.UniqueConstraint("user_id"),
    )
    op.create_table(
        "voice_commands",
        *_owned(),
        sa.Column("intent", sa.String(40), nullable=False),
        sa.Column("risk", sa.String(10), nullable=False),
        sa.Column("outcome", sa.String(20), nullable=False),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("speaker", sa.String(20), nullable=False),
    )
    op.create_index("ix_voice_commands_user_created", "voice_commands", ["user_id", "created_at"])


def downgrade() -> None:
    op.drop_table("voice_commands")
    op.drop_table("voice_settings")
