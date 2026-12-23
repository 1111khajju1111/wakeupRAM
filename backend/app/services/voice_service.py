import uuid
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.timeutils import utcnow
from app.models.voice import VoiceCommand, VoiceNickname, VoiceSettings
from app.schemas.voice import Nickname, VoiceCommandCreate, VoiceSettingsUpdate

NULLABLE = {"music_app", "weather_place", "favourite_playlist"}


class NotFoundError(Exception):
    pass


class BackupOffError(Exception):
    pass


def get_settings(db: Session, user_id: uuid.UUID) -> VoiceSettings:
    stmt = select(VoiceSettings).where(VoiceSettings.user_id == user_id)
    row = db.execute(stmt).scalar_one_or_none()
    if row is None:
        row = VoiceSettings(user_id=user_id)
        db.add(row)
        try:
            db.commit()
        except IntegrityError:  # two requests at once
            db.rollback()
            return db.execute(stmt).scalar_one()
        db.refresh(row)
    return row


def update_settings(db: Session, user_id: uuid.UUID, payload: VoiceSettingsUpdate) -> VoiceSettings:
    row = get_settings(db, user_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        if value in (None, ""):
            if field not in NULLABLE:
                continue
            value = None
        setattr(row, field, value)
    if not row.backup_nicknames:
        db.execute(delete(VoiceNickname).where(VoiceNickname.user_id == user_id))
    if not row.history_enabled:
        db.execute(delete(VoiceCommand).where(VoiceCommand.user_id == user_id))
    db.commit()
    db.refresh(row)
    _expire(db, user_id, row.history_days)
    return row


def _expire(db: Session, user_id: uuid.UUID, days: int) -> None:
    cutoff = utcnow() - timedelta(days=days)
    db.execute(
        delete(VoiceCommand)
        .where(VoiceCommand.user_id == user_id, VoiceCommand.created_at < cutoff)
        .execution_options(synchronize_session=False)
    )
    db.commit()


def record_command(db: Session, user_id: uuid.UUID, payload: VoiceCommandCreate) -> VoiceCommand | None:
    """None when the user has turned history off."""
    if not get_settings(db, user_id).history_enabled:
        return None
    row = VoiceCommand(user_id=user_id, **payload.model_dump())
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def list_commands(db: Session, user_id: uuid.UUID, limit: int) -> list[VoiceCommand]:
    _expire(db, user_id, get_settings(db, user_id).history_days)
    stmt = (
        select(VoiceCommand)
        .where(VoiceCommand.user_id == user_id)
        .order_by(VoiceCommand.created_at.desc(), VoiceCommand.id)
        .limit(limit)
    )
    return list(db.execute(stmt).scalars())


def delete_command(db: Session, user_id: uuid.UUID, command_id: uuid.UUID) -> None:
    result = db.execute(delete(VoiceCommand).where(VoiceCommand.user_id == user_id, VoiceCommand.id == command_id))
    db.commit()
    if result.rowcount == 0:
        raise NotFoundError("Command not found")


def clear_commands(db: Session, user_id: uuid.UUID) -> None:
    db.execute(delete(VoiceCommand).where(VoiceCommand.user_id == user_id))
    db.commit()


def expire_all(db: Session, user_id: uuid.UUID) -> None:
    """Called by the scheduler, so history also expires for someone who has
    stopped opening the app. Doesn't create settings for people without any."""
    days = db.execute(select(VoiceSettings.history_days).where(VoiceSettings.user_id == user_id)).scalar_one_or_none()
    if days is not None:
        _expire(db, user_id, days)


def list_nicknames(db: Session, user_id: uuid.UUID) -> list[VoiceNickname]:
    stmt = select(VoiceNickname).where(VoiceNickname.user_id == user_id)
    return list(db.execute(stmt.order_by(VoiceNickname.kind, VoiceNickname.nickname)).scalars())


def replace_nicknames(db: Session, user_id: uuid.UUID, nicknames: list[Nickname]) -> list[VoiceNickname]:
    """The phone holds the real list; this makes the copy match it."""
    if not get_settings(db, user_id).backup_nicknames:
        raise BackupOffError("Nickname backup is turned off")
    db.execute(delete(VoiceNickname).where(VoiceNickname.user_id == user_id))
    unique = {(item.kind, item.nickname.casefold()): item for item in nicknames}
    db.add_all(VoiceNickname(user_id=user_id, **item.model_dump()) for item in unique.values())
    db.commit()
    return list_nicknames(db, user_id)
