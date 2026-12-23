"""
User-local time.

"Today" must mean the user's calendar day, not the server's. The API server
runs in UTC, so for a user in India everything logged between 00:00 and 05:30
used to land on the previous day. Every endpoint that needs a calendar day
goes through these helpers, driven by Profile.timezone (an IANA name the
client reports after sign-in).
"""
import uuid
from datetime import date, datetime, time, timedelta, timezone, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.profile import Profile


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def as_aware_utc(moment: datetime) -> datetime:
    """SQLite (tests) drops tzinfo on round-trip; PostgreSQL keeps it."""
    return moment.replace(tzinfo=timezone.utc) if moment.tzinfo is None else moment


def is_valid_timezone(name: str) -> bool:
    try:
        ZoneInfo(name)
        return True
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return False


def zone_from_name(name: str | None) -> tzinfo:
    if not name:
        return timezone.utc
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return timezone.utc


def zone_for_user(db: Session, user_id: uuid.UUID) -> tzinfo:
    name = db.execute(select(Profile.timezone).where(Profile.user_id == user_id)).scalar_one_or_none()
    return zone_from_name(name)


def local_today(db: Session, user_id: uuid.UUID, now: datetime | None = None) -> date:
    return (now or utcnow()).astimezone(zone_for_user(db, user_id)).date()


def local_day_bounds_utc(day: date, tz: tzinfo) -> tuple[datetime, datetime]:
    """[start, end) of a local calendar day, as UTC instants."""
    start = datetime.combine(day, time.min, tzinfo=tz)
    end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz)
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc)
