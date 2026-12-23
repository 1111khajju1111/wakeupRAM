"""
Background notification scheduler.

Every SCHEDULER_INTERVAL_MINUTES one worker walks active users, generates
whatever notifications have become due, and expires stale ones.

- Several workers or instances can run this. Each tick takes a PostgreSQL
  advisory lock; whoever loses skips the tick. The lock is transaction-scoped
  so it also works through a transaction-pooling proxy and can't outlive a
  crashed process.
- Nothing is remembered between ticks. Eligibility comes from the database
  and every row has a unique dedupe key, so after downtime the next tick
  produces what was missed and never repeats what exists.
- This creates records. It can't wake a phone: that needs push messaging
  (FCM), which the project doesn't have. See docs/ANDROID.md.
"""
import uuid
from collections.abc import Callable

from apscheduler.schedulers.background import BackgroundScheduler
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.logging import get_logger
from app.models.user import User
from app.services import notification_service, voice_service

logger = get_logger("wakeupram.scheduler")
# Any constant works as long as nothing else in this database uses it.
ADVISORY_LOCK_KEY = 0x57414B45  # "WAKE"


def _active_user_ids(session: Session) -> list[uuid.UUID]:
    return list(session.execute(select(User.id).where(User.is_active.is_(True)).order_by(User.id)).scalars())


def run_tick(engine: Engine, session_factory: Callable[[], Session]) -> int | None:
    """Returns how many notifications were created, or None if another worker
    holds the lock."""
    with engine.connect() as lock_connection, lock_connection.begin():
        if engine.dialect.name == "postgresql":
            acquired = lock_connection.execute(
                text("SELECT pg_try_advisory_xact_lock(:key)"), {"key": ADVISORY_LOCK_KEY}
            ).scalar_one()
            if not acquired:
                return None

        with session_factory() as session:
            user_ids = _active_user_ids(session)

        created = 0
        for user_id in user_ids:
            # A session each, so one user's bad data can't stop the rest.
            with session_factory() as session:
                try:
                    notification_service.expire_stale(session, user_id)
                    created += len(notification_service.generate_for_user(session, user_id))
                    voice_service.expire_all(session, user_id)
                except Exception:  # noqa: BLE001
                    session.rollback()
                    logger.exception("scheduler_user_failed", extra={"user_id": str(user_id)})
        logger.info("scheduler_tick", extra={"users": len(user_ids), "notifications_created": created})
        return created


def start(engine: Engine, session_factory: Callable[[], Session]) -> BackgroundScheduler:
    def job() -> None:
        try:
            run_tick(engine, session_factory)
        except Exception:  # noqa: BLE001 - e.g. database briefly down; next tick retries
            logger.exception("scheduler_tick_failed")

    scheduler = BackgroundScheduler(timezone="UTC")
    scheduler.add_job(
        job,
        "interval",
        minutes=get_settings().SCHEDULER_INTERVAL_MINUTES,
        id="notifications",
        max_instances=1,
        coalesce=True,
    )
    scheduler.start()
    logger.info("scheduler_started")
    return scheduler
