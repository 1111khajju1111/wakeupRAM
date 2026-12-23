"""
Test fixtures.

Runs on in-memory SQLite by default. Set TEST_DATABASE_URL to a throwaway
PostgreSQL database to run the same suite there; tests that need real
PostgreSQL behaviour (advisory locks, migrations, concurrency) are marked
`postgres` and skipped without it. CI runs both.
"""
import os

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")
# Assigned, not setdefault: tests drop tables, so a DATABASE_URL left in the
# shell must never be what they run against.
os.environ["DATABASE_URL"] = TEST_DATABASE_URL or "sqlite:///:memory:"
os.environ["JWT_SECRET_KEY"] = "test-secret-key-not-for-production-use"
os.environ["ENVIRONMENT"] = "test"
os.environ["AI_PROVIDER"] = "deterministic"
os.environ["EMAIL_PROVIDER"] = "none"
os.environ["SCHEDULER_ENABLED"] = "false"
os.environ["FRONTEND_BASE_URL"] = "https://app.example.test"

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import models as _models  # noqa: F401  ensures all tables register on Base.metadata
from app.core.rate_limit import limiter
from app.database.base import Base
from app.database.session import get_db
from app.main import app


def pytest_collection_modifyitems(items):
    if TEST_DATABASE_URL:
        return
    skip = pytest.mark.skip(reason="needs PostgreSQL: set TEST_DATABASE_URL")
    for item in items:
        if "postgres" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(autouse=True)
def _rate_limiter():
    # Every test shares one process-wide limiter and one client address, so
    # limits are off unless a test is about them (see test_security.py).
    limiter.reset()
    limiter.enabled = False
    yield
    limiter.enabled = True


@pytest.fixture(scope="session")
def _pg_engine():
    if not TEST_DATABASE_URL:
        yield None
        return
    engine = create_engine(TEST_DATABASE_URL)
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
    Base.metadata.create_all(bind=engine)
    yield engine
    engine.dispose()


@pytest.fixture()
def db_engine(_pg_engine):
    if _pg_engine is not None:
        yield _pg_engine
        names = ", ".join(table.name for table in Base.metadata.sorted_tables)
        with _pg_engine.begin() as connection:
            connection.execute(text(f"TRUNCATE {names} CASCADE"))
        return

    engine = create_engine(
        "sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )

    @event.listens_for(engine, "connect")
    def _enforce_foreign_keys(connection, _):
        # Off by default in SQLite; without it cascades silently do nothing.
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(bind=engine)
    yield engine
    engine.dispose()


@pytest.fixture()
def db_session(db_engine):
    session = sessionmaker(autocommit=False, autoflush=False, bind=db_engine)()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(db_session):
    def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
