"""
Notification engine (section 18).

This is the piece section 18 asks be more than a reminder list: scheduled,
contextual, deadline, and habit-intervention notifications, generated
deterministically from a user's own data, gated by per-user preferences
(quiet hours, a daily cap, per-type opt-out) so the system stays
configurable and non-spammy rather than firing everything the moment it's
technically true.

Three sources are wired up here, each reusing an existing service rather
than duplicating its logic:
  - deadline: upcoming Countdown targets (section 17), at each countdown's
    own configured offsets.
  - habit_intervention: a habit that's due today, not yet logged, once the
    day has reached a risk hour — reusing habit_service.is_due_today /
    calculate streak data, not a second copy of habit due-logic.
  - behavioral: a detected smoking pattern (Phase 7's
    smoking_service.detect_patterns) that's cleared its threshold today —
    this is exactly the "Phase 7's detect_patterns output should start
    earning its keep" hook the Phase 7 README note asked for.

When each kind is created:
  - Countdown reminders are written as future-dated `pending` rows the moment
    a countdown is created or edited (sync_countdown_reminders), so the phone
    can hand them to Android's alarm scheduler and fire them offline.
    Editing, pausing or deleting the countdown cancels rows not yet fired.
  - Everything else is generated when it becomes true, by generate_for_user,
    which both the scheduler (app/notifications/scheduler.py) and
    POST /notifications/refresh call.

Hours ("quiet hours", the habit risk hour, "today") are the user's local time.

Every candidate carries a dedupe_key so re-running generation (whether from
a user opening the app twice or a future scheduler running every few
minutes) never creates duplicate notifications for the same underlying
event.
"""
import uuid
from datetime import datetime, timedelta, timezone, tzinfo

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.notification import (
    DEFAULT_ENABLED_TYPES,
    DEFAULT_MAX_PER_DAY,
    Notification,
    NotificationPreference,
)
from app.schemas.notification import NotificationPreferenceUpdate, NotificationStatusUpdate
from app.core.config import get_settings
from app.core.timeutils import local_day_bounds_utc, utcnow, zone_for_user
from app.models.countdown import Countdown
from app.services import countdown_service, habit_service, smoking_service

settings = get_settings()

# Habit-intervention notifications only fire once the day has reached this
# local hour — nudging about an undone habit at 7am would be premature, not
# an intervention. A constant, not a magic number scattered inline; tune
# here if it needs to change.
HABIT_RISK_HOUR = 18

# How long after a countdown's target its last reminders may still be created.
PAST_EVENT_GRACE = timedelta(hours=1)


class NotFoundError(Exception):
    pass


class InvalidStatusTransitionError(Exception):
    pass


_now = utcnow


def _as_aware_utc(moment: datetime) -> datetime:
    """Same defensive normalization used in smoking_service/countdown_service:
    SQLite (tests) doesn't round-trip tzinfo the way Postgres (production)
    does."""
    if moment.tzinfo is None:
        return moment.replace(tzinfo=timezone.utc)
    return moment


def _format_offset(offset_minutes: int) -> str:
    if offset_minutes <= 0:
        return "now"
    if offset_minutes % 1440 == 0:
        days = offset_minutes // 1440
        return f"{days} day{'s' if days != 1 else ''}"
    if offset_minutes % 60 == 0:
        hours = offset_minutes // 60
        return f"{hours} hour{'s' if hours != 1 else ''}"
    return f"{offset_minutes} minute{'s' if offset_minutes != 1 else ''}"


# ---- Preferences ----


def get_preferences(db: Session, user_id: uuid.UUID) -> NotificationPreference:
    pref = db.execute(
        select(NotificationPreference).where(NotificationPreference.user_id == user_id)
    ).scalar_one_or_none()
    if pref is None:
        pref = NotificationPreference(
            user_id=user_id,
            max_per_day=DEFAULT_MAX_PER_DAY,
            enabled_types=dict(DEFAULT_ENABLED_TYPES),
        )
        db.add(pref)
        db.commit()
        db.refresh(pref)
    return pref


def update_preferences(
    db: Session, user_id: uuid.UUID, payload: NotificationPreferenceUpdate
) -> NotificationPreference:
    pref = get_preferences(db, user_id)
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(pref, field, value)
    db.add(pref)
    db.commit()
    if changes.keys() & {"quiet_hours_start_hour", "quiet_hours_end_hour", "enabled_types"}:
        resync_countdown_reminders(db, user_id)
    db.refresh(pref)
    return pref


def _is_quiet_hours(pref: NotificationPreference, moment: datetime) -> bool:
    start, end = pref.quiet_hours_start_hour, pref.quiet_hours_end_hour
    if start is None or end is None or start == end:
        return False
    hour = moment.hour
    if start < end:
        return start <= hour < end
    return hour >= start or hour < end  # wraps past midnight, e.g. 22 -> 7


def _defer_past_quiet_hours(pref: NotificationPreference, moment: datetime, tz: tzinfo) -> datetime:
    local = moment.astimezone(tz)
    if not _is_quiet_hours(pref, local):
        return moment
    candidate = local.replace(hour=pref.quiet_hours_end_hour, minute=0, second=0, microsecond=0)
    if candidate <= local:
        candidate += timedelta(days=1)
    return candidate.astimezone(timezone.utc)


def _reminder_time(
    pref: NotificationPreference, threshold: datetime, target: datetime, now: datetime, tz: tzinfo
) -> datetime | None:
    """When to show a countdown reminder whose offset lands at `threshold`.
    Quiet hours push it later, unless that would be after the event itself
    (a 6am exam with quiet hours until 7), in which case it moves to just
    before quiet hours begin. None when there is no future moment left."""
    trigger = _defer_past_quiet_hours(pref, threshold, tz)
    if trigger >= target and trigger != threshold:
        local = threshold.astimezone(tz)
        quiet_start = local.replace(hour=pref.quiet_hours_start_hour, minute=0, second=0, microsecond=0)
        if quiet_start > local:
            quiet_start -= timedelta(days=1)
        trigger = (quiet_start - timedelta(minutes=1)).astimezone(timezone.utc)
    return trigger if trigger > now else None


def _deadline_body(title: str, trigger_at: datetime, target: datetime) -> str:
    """Describes the gap at the moment the notification is actually shown,
    which quiet hours can make different from the configured offset."""
    lead_minutes = round((target - trigger_at).total_seconds() / 60)
    if lead_minutes < 0:
        return f'"{title}" passed during your quiet hours.'
    if lead_minutes < 1:
        return f'"{title}" is now.'
    if lead_minutes >= 1440:
        lead_minutes = round(lead_minutes / 1440) * 1440
    elif lead_minutes > 120:
        lead_minutes = round(lead_minutes / 60) * 60
    return f'"{title}" is {_format_offset(lead_minutes)} away.'


# ---- Countdown reminder records ----


def _reminder_key(countdown_id: uuid.UUID, offset: int, target: datetime) -> str:
    return f"countdown:{countdown_id}:{offset}:{target.strftime('%Y-%m-%dT%H:%MZ')}"


def cancel_countdown_reminders(
    db: Session, user_id: uuid.UUID, countdown_id: uuid.UUID, *, keep: set[str] = frozenset()
) -> None:
    """Cancels reminders that haven't fired. Does not commit."""
    rows = db.execute(
        select(Notification).where(
            Notification.user_id == user_id,
            Notification.source_type == "countdown",
            Notification.source_id == countdown_id,
            Notification.status == "pending",
        )
    ).scalars()
    for row in rows:
        if row.dedupe_key not in keep:
            row.status = "cancelled"


def sync_countdown_reminders(db: Session, countdown: Countdown, now: datetime | None = None) -> None:
    """Makes the pending reminder rows match the countdown as it is now.
    Safe to call repeatedly."""
    now = now or _now()
    pref = get_preferences(db, countdown.user_id)
    tz = zone_for_user(db, countdown.user_id)
    target = _as_aware_utc(countdown.target_datetime).astimezone(timezone.utc)

    # `current` are reminders still valid for this version of the countdown,
    # including ones already due; `wanted` is the subset still in the future.
    current: set[str] = set()
    wanted: dict[str, datetime] = {}
    if countdown.is_active and pref.enabled_types.get("deadline", True):
        for offset in set(countdown.notification_offsets_minutes):
            current.add(_reminder_key(countdown.id, offset, target))
            threshold = target - timedelta(minutes=offset)
            # Already past: generate_for_user owns reminders that are due now.
            trigger = _reminder_time(pref, threshold, target, now, tz) if threshold > now else None
            if trigger is not None and trigger not in wanted.values():
                wanted[_reminder_key(countdown.id, offset, target)] = trigger

    cancel_countdown_reminders(db, countdown.user_id, countdown.id, keep=current)
    existing = {
        row.dedupe_key: row
        for row in db.execute(
            select(Notification).where(
                Notification.user_id == countdown.user_id, Notification.dedupe_key.in_(wanted)
            )
        ).scalars()
    }
    for key, trigger in wanted.items():
        row = existing.get(key)
        if row is None:
            row = Notification(
                user_id=countdown.user_id,
                type="deadline",
                source_type="countdown",
                source_id=countdown.id,
                dedupe_key=key,
                status="pending",
            )
            db.add(row)
        elif row.status == "cancelled":
            row.status = "pending"  # edited away and back again
        elif row.status != "pending":
            continue
        row.title = countdown.title
        row.body = _deadline_body(countdown.title, trigger, target)
        row.trigger_at = trigger
    db.commit()


def resync_countdown_reminders(db: Session, user_id: uuid.UUID) -> None:
    for countdown in countdown_service.list_countdowns(db, user_id):
        sync_countdown_reminders(db, countdown)


def expire_stale(db: Session, user_id: uuid.UUID, now: datetime | None = None) -> int:
    """A nudge shown a day late is noise; retire it instead."""
    cutoff = (now or _now()) - timedelta(hours=settings.NOTIFICATION_EXPIRE_HOURS)
    result = db.execute(
        update(Notification)
        .where(
            Notification.user_id == user_id, Notification.status == "pending", Notification.trigger_at < cutoff
        )
        .values(status="expired")
    )
    db.commit()
    return result.rowcount


# ---- Candidate generation (each source is independently testable) ----


def _deadline_candidates(db: Session, user_id: uuid.UUID, now: datetime) -> list[dict]:
    candidates: list[dict] = []
    for countdown in countdown_service.list_countdowns(db, user_id, active_only=True):
        target = _as_aware_utc(countdown.target_datetime)
        if now >= target + PAST_EVENT_GRACE:
            continue  # reminding about an event that already happened isn't useful
        for offset in countdown.notification_offsets_minutes:
            threshold = target - timedelta(minutes=offset)
            if now < threshold:
                continue
            candidates.append(
                {
                    "type": "deadline",
                    "title": countdown.title,
                    "target": target,
                    "source_type": "countdown",
                    "source_id": countdown.id,
                    "dedupe_key": _reminder_key(countdown.id, offset, target),
                    "trigger_at": max(threshold, now),
                }
            )
    return candidates


def _habit_intervention_candidates(db: Session, user_id: uuid.UUID, now: datetime) -> list[dict]:
    """`now` is in the user's timezone."""
    if now.hour < HABIT_RISK_HOUR:
        return []

    today = now.date()
    candidates: list[dict] = []
    for habit in habit_service.list_habits(db, user_id, active_only=True):
        if not habit_service.is_due_today(habit, today):
            continue
        completed_today = any(log.completed_on == today for log in habit.logs)
        if completed_today:
            continue
        candidates.append(
            {
                "type": "habit_intervention",
                "title": habit.title,
                "body": f'"{habit.title}" hasn\'t been logged yet today.',
                "source_type": "habit",
                "source_id": habit.id,
                "dedupe_key": f"habit:{habit.id}:{today.isoformat()}",
                "trigger_at": now,
            }
        )
    return candidates


def _behavioral_candidates(db: Session, user_id: uuid.UUID, now: datetime) -> list[dict]:
    today = now.date()
    candidates: list[dict] = []
    for pattern in smoking_service.detect_patterns(db, user_id):
        candidates.append(
            {
                "type": "behavioral",
                "title": "Smoking pattern noticed",
                "body": pattern["description"],
                "source_type": "smoking_pattern",
                "source_id": None,
                "dedupe_key": f"smoking_pattern:{pattern['pattern_type']}:{today.isoformat()}",
                "trigger_at": now,
            }
        )
    return candidates


# ---- Engine ----


def generate_for_user(db: Session, user_id: uuid.UUID, now: datetime | None = None) -> list[Notification]:
    """`now` is injectable for tests that need deterministic hour-of-day
    behavior (habit-intervention risk hour, quiet hours); production call
    sites simply omit it and get the real current time."""
    now = now or _now()
    pref = get_preferences(db, user_id)
    tz = zone_for_user(db, user_id)
    local_now = now.astimezone(tz)

    # Priority order: an imminent deadline matters more than a same-day
    # habit nudge or a behavioral observation, so if the daily cap is close
    # to full, deadlines are the ones that still get through.
    candidates = (
        _deadline_candidates(db, user_id, now)
        + _habit_intervention_candidates(db, user_id, local_now)
        + _behavioral_candidates(db, user_id, local_now)
    )
    candidates = [c for c in candidates if pref.enabled_types.get(c["type"], True)]

    existing_keys = set(
        db.execute(
            select(Notification.dedupe_key).where(
                Notification.user_id == user_id, Notification.dedupe_key.isnot(None)
            )
        ).scalars()
    )
    candidates = [c for c in candidates if c["dedupe_key"] not in existing_keys]

    # Counted by when a notification is shown, not when its row was written:
    # reminders for next month's countdown must not use up today's quota.
    day_start, day_end = local_day_bounds_utc(local_now.date(), tz)
    today_count = db.execute(
        select(func.count())
        .select_from(Notification)
        .where(
            Notification.user_id == user_id,
            Notification.trigger_at >= day_start,
            Notification.trigger_at < day_end,
            Notification.status.notin_(("cancelled", "expired")),
            Notification.source_type.is_distinct_from("reminder"),
        )
    ).scalar_one()
    remaining_quota = max(0, pref.max_per_day - today_count)

    created: list[Notification] = []
    for candidate in candidates[:remaining_quota]:
        trigger_at = _defer_past_quiet_hours(pref, candidate["trigger_at"], tz)
        notification = Notification(
            user_id=user_id,
            type=candidate["type"],
            title=candidate["title"],
            body=candidate.get("body") or _deadline_body(candidate["title"], trigger_at, candidate["target"]),
            source_type=candidate["source_type"],
            source_id=candidate["source_id"],
            dedupe_key=candidate["dedupe_key"],
            trigger_at=trigger_at,
            status="pending",
        )
        # One at a time under a savepoint: if another worker just wrote the
        # same dedupe_key, only this row is skipped.
        try:
            with db.begin_nested():
                db.add(notification)
        except IntegrityError:
            continue
        created.append(notification)

    db.commit()
    for notification in created:
        db.refresh(notification)
    return created


# ---- CRUD / status ----


class PastReminderError(Exception):
    pass


def create_reminder(
    db: Session, user_id: uuid.UUID, title: str, remind_at: datetime, new_id: uuid.UUID | None = None
) -> Notification:
    """A reminder the user asked for at an exact time. Quiet hours and the
    daily limit are for what Ram starts by himself; this they chose."""
    if remind_at <= _now():
        raise PastReminderError("That time has already passed")
    reminder = Notification(
        **({"id": new_id} if new_id else {}),
        user_id=user_id,
        type="scheduled",
        title=title.strip(),
        body="You asked me to remind you.",
        source_type="reminder",
        trigger_at=remind_at.astimezone(timezone.utc),
        status="pending",
    )
    db.add(reminder)
    db.commit()
    db.refresh(reminder)
    return reminder


def list_notifications(db: Session, user_id: uuid.UUID, status: str | None = None) -> list[Notification]:
    stmt = select(Notification).where(Notification.user_id == user_id)
    if status is not None:
        stmt = stmt.where(Notification.status == status)
    else:
        stmt = stmt.where(Notification.status != "cancelled")
    return list(db.execute(stmt.order_by(Notification.trigger_at.desc()).limit(200)).scalars())


def _get_owned_notification(db: Session, user_id: uuid.UUID, notification_id: uuid.UUID) -> Notification:
    notification = db.execute(
        select(Notification).where(Notification.id == notification_id, Notification.user_id == user_id)
    ).scalar_one_or_none()
    if notification is None:
        raise NotFoundError("Notification not found")
    return notification


def update_status(
    db: Session, user_id: uuid.UUID, notification_id: uuid.UUID, payload: NotificationStatusUpdate
) -> Notification:
    notification = _get_owned_notification(db, user_id, notification_id)
    if notification.status in ("dismissed", "cancelled", "expired"):
        raise InvalidStatusTransitionError(f"Notification already {notification.status}")
    if payload.status == "delivered" and notification.status == "actioned":
        return notification  # a late delivery report must not undo the user's action

    notification.status = payload.status
    now = _now()
    if payload.status == "delivered" and notification.delivered_at is None:
        notification.delivered_at = now
    if payload.status == "actioned":
        notification.actioned_at = now
        if notification.delivered_at is None:
            notification.delivered_at = now

    db.add(notification)
    db.commit()
    db.refresh(notification)
    return notification
