"""Behaviour SQLite can't show. Needs TEST_DATABASE_URL."""
import os
import subprocess
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import create_engine, func, inspect, select, text
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.models.habit import HabitLog
from app.models.notification import Notification
from app.notifications import scheduler
from app.schemas.countdown import CountdownCreate
from app.schemas.habit import HabitCreate, HabitLogCreate
from app.schemas.health import WaterLogCreate
from app.services import auth_service, countdown_service, habit_service, health_service, session_service
from tests.conftest import TEST_DATABASE_URL

pytestmark = pytest.mark.postgres
BACKEND = Path(__file__).resolve().parent.parent


@pytest.fixture()
def factory(db_engine):
    return sessionmaker(bind=db_engine, autoflush=False)


@pytest.fixture()
def user(factory):
    with factory() as db:
        return auth_service.register_user(db, "pg@example.com", "strongpassword123").id


def _due_countdown(factory, user_id):
    with factory() as db:
        countdown_service.create_countdown(
            db,
            user_id,
            CountdownCreate(
                title="Exam",
                target_datetime=datetime.now(timezone.utc) + timedelta(minutes=30),
                notification_offsets_minutes=[60],
            ),
        )


def _count(factory, model):
    with factory() as db:
        return db.execute(select(func.count()).select_from(model)).scalar_one()


def _race(function, workers=8):
    with ThreadPoolExecutor(workers) as pool:
        return list(pool.map(lambda _: function(), range(workers)))


def test_tick_skips_while_another_worker_holds_the_lock(db_engine, factory, user):
    _due_countdown(factory, user)
    with db_engine.connect() as other, other.begin():
        other.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": scheduler.ADVISORY_LOCK_KEY})
        assert scheduler.run_tick(db_engine, factory) is None
    assert scheduler.run_tick(db_engine, factory) == 1  # lock released with the transaction


def test_many_workers_ticking_at_once_create_one_notification(db_engine, factory, user):
    _due_countdown(factory, user)
    results = _race(lambda: scheduler.run_tick(db_engine, factory))
    assert sum(r or 0 for r in results) == 1
    assert _count(factory, Notification) == 1


def test_missed_ticks_are_recovered_without_repeats(db_engine, factory, user):
    _due_countdown(factory, user)  # due before any scheduler ran
    assert scheduler.run_tick(db_engine, factory) == 1
    assert scheduler.run_tick(db_engine, factory) == 0  # e.g. after a restart


def test_one_users_failure_does_not_stop_the_others(db_engine, factory, user, monkeypatch):
    with factory() as db:
        second = auth_service.register_user(db, "pg2@example.com", "strongpassword123").id
    _due_countdown(factory, user), _due_countdown(factory, second)
    real, bad = scheduler.notification_service.generate_for_user, min(user, second)

    def flaky(db, user_id, now=None):
        if user_id == bad:
            raise RuntimeError("boom")
        return real(db, user_id, now)

    monkeypatch.setattr(scheduler.notification_service, "generate_for_user", flaky)
    assert scheduler.run_tick(db_engine, factory) == 1


def test_scheduler_starts_and_stops(db_engine, factory):
    running = scheduler.start(db_engine, factory)
    assert running.get_job("notifications") is not None
    running.shutdown(wait=True)


def test_simultaneous_habit_taps_log_once(factory, user):
    with factory() as db:
        habit_id = habit_service.create_habit(db, user, HabitCreate(title="Read")).id

    def tap():
        with factory() as db:
            return habit_service.log_habit_completion(db, user, habit_id, HabitLogCreate()).id

    assert len(set(_race(tap))) == 1
    assert _count(factory, HabitLog) == 1


def test_simultaneous_water_retries_log_once(factory, user):
    request_id = str(uuid.uuid4())

    def tap():
        with factory() as db:
            return health_service.create_water_log(db, user, WaterLogCreate(amount_ml=250), request_id).id

    assert len(set(_race(tap))) == 1


def test_simultaneous_refreshes_agree_on_one_token(factory, user):
    with factory() as db:
        _, refresh = session_service.open_session(db, auth_service.find_by_email(db, "pg@example.com"))

    def rotate():
        with factory() as db:
            return session_service.rotate(db, refresh)[2]

    assert len(set(_race(rotate))) == 1


# ---- Migrations, in their own schema-less scratch database ----


@pytest.fixture()
def scratch_url():
    admin = create_engine(TEST_DATABASE_URL, isolation_level="AUTOCOMMIT")
    name = f"ram_mig_{uuid.uuid4().hex[:8]}"
    with admin.connect() as connection:
        connection.execute(text(f"CREATE DATABASE {name}"))
    yield admin.url.set(database=name).render_as_string(hide_password=False)
    with admin.connect() as connection:
        connection.execute(text(f"DROP DATABASE {name} WITH (FORCE)"))
    admin.dispose()


def _alembic(url, *args):
    result = subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND, env={**os.environ, "DATABASE_URL": url}, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr[-2000:]


def test_migrations_build_the_schema_the_models_expect(scratch_url):
    _alembic(scratch_url, "upgrade", "head")
    engine = create_engine(scratch_url)
    inspector = inspect(engine)
    for table in Base.metadata.sorted_tables:
        columns = {c["name"]: c for c in inspector.get_columns(table.name)}
        assert set(columns) == {c.name for c in table.columns}, table.name
        in_db = {tuple(fk["constrained_columns"]): fk["options"].get("ondelete") for fk in inspector.get_foreign_keys(table.name)}
        in_model = {(fk.parent.name,): fk.ondelete for fk in table.foreign_keys}
        assert in_db == in_model, table.name
        unique = {tuple(sorted(u["column_names"])) for u in inspector.get_unique_constraints(table.name)}
        unique |= {tuple(sorted(i["column_names"])) for i in inspector.get_indexes(table.name) if i["unique"]}
        wanted = {tuple(sorted(c.name for c in k.columns)) for k in table.constraints if k.__visit_name__ == "unique_constraint"}
        wanted |= {tuple(sorted(c.name for c in i.columns)) for i in table.indexes if i.unique}
        assert wanted <= unique, table.name
    engine.dispose()


def test_0012_keeps_existing_data_and_removes_only_duplicate_habit_logs(scratch_url):
    _alembic(scratch_url, "upgrade", "0011")
    engine, user_id, habit_id = create_engine(scratch_url), uuid.uuid4(), uuid.uuid4()
    with engine.begin() as db:
        db.execute(text("INSERT INTO users (id, email, hashed_password, is_active, is_verified) VALUES (:u,'a@b.c','x',true,false)"), {"u": user_id})
        db.execute(text("INSERT INTO habits (id, user_id, title) VALUES (:h,:u,'Read')"), {"h": habit_id, "u": user_id})
        for day, note in (("2026-12-01", "first"), ("2026-12-01", "second"), ("2026-12-02", "other")):
            db.execute(
                text("INSERT INTO habit_logs (id, habit_id, user_id, completed_on, notes, logged_at) "
                     "VALUES (:i,:h,:u,:d,:n, clock_timestamp())"),
                {"i": uuid.uuid4(), "h": habit_id, "u": user_id, "d": day, "n": note},
            )
        db.execute(text("INSERT INTO water_logs (id, user_id, amount_ml, logged_at) VALUES (:i,:u,250,now())"), {"i": uuid.uuid4(), "u": user_id})
    _alembic(scratch_url, "upgrade", "head")
    with engine.connect() as db:
        notes = db.execute(text("SELECT notes FROM habit_logs ORDER BY completed_on")).scalars().all()
        assert notes == ["first", "other"]
        assert db.execute(text("SELECT count(*) FROM water_logs")).scalar_one() == 1
    _alembic(scratch_url, "downgrade", "0011")
    _alembic(scratch_url, "upgrade", "head")
    with engine.connect() as db:
        assert db.execute(text("SELECT count(*) FROM habit_logs")).scalar_one() == 2
    engine.dispose()
