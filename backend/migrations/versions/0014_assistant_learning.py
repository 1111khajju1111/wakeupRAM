"""insight outcomes, nickname backup, favourite playlist

Adds two tables and two columns with defaults; no existing data changes.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-19
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0014"
down_revision: Union[str, None] = "0013"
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
    op.add_column("voice_settings", sa.Column("favourite_playlist", sa.String(120), nullable=True))
    op.add_column(
        "voice_settings", sa.Column("backup_nicknames", sa.Boolean(), nullable=False, server_default=sa.false())
    )
    op.create_table(
        "voice_nicknames",
        *_owned(),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("nickname", sa.String(80), nullable=False),
        sa.Column("target", sa.String(120), nullable=False),
        sa.UniqueConstraint("user_id", "kind", "nickname"),
    )
    op.create_index("ix_voice_nicknames_user_id", "voice_nicknames", ["user_id"])
    op.create_table(
        "insight_events",
        *_owned(),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("shown_on", sa.Date(), nullable=False),
        sa.Column("followed", sa.Boolean(), nullable=True),
        sa.Column("helpful", sa.Boolean(), nullable=True),
        sa.UniqueConstraint("user_id", "key", "shown_on"),
    )
    op.create_index("ix_insight_events_user_id", "insight_events", ["user_id"])


def downgrade() -> None:
    op.drop_table("insight_events")
    op.drop_table("voice_nicknames")
    op.drop_column("voice_settings", "backup_nicknames")
    op.drop_column("voice_settings", "favourite_playlist")
