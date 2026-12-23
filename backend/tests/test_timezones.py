"""The server runs in UTC; the user doesn't."""
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

from app.core import timeutils
from app.services import notification_service, smoking_service
from tests.helpers import register_and_login

# 02:00 on 11 March in India is still 20:30 on 10 March in UTC.
EARLY_MORNING_IST = datetime(2027, 3, 10, 20, 30, tzinfo=timezone.utc)


@pytest.fixture()
def india(client, monkeypatch):
    headers = register_and_login(client)
    response = client.patch("/api/v1/users/me/profile", json={"timezone": "Asia/Calcutta"}, headers=headers)
    assert response.status_code == 200
    monkeypatch.setattr(timeutils, "utcnow", lambda: EARLY_MORNING_IST)
    return headers


def test_today_is_the_users_calendar_day(client, india):
    client.post(
        "/api/v1/tasks",
        json={"title": "Morning run", "due_date": "2027-03-11", "is_daily_mission": True},
        headers=india,
    )
    assert client.get("/api/v1/today", headers=india).json()["mission"]["title"] == "Morning run"


def test_habit_logged_after_midnight_counts_for_the_new_day(client, india):
    habit = client.post("/api/v1/habits", json={"title": "Read"}, headers=india).json()
    log = client.post(f"/api/v1/habits/{habit['id']}/logs", json={}, headers=india).json()
    assert log["completed_on"] == "2027-03-11"
    assert client.get("/api/v1/habits", headers=india).json()[0]["completed_today"] is True


def test_health_day_starts_at_local_midnight(client, india):
    for logged_at, amount in (("2027-03-10T18:00:00Z", 100), ("2027-03-10T19:00:00Z", 250)):
        client.post("/api/v1/health/water", json={"amount_ml": amount, "logged_at": logged_at}, headers=india)
    # 18:00Z is 23:30 the previous evening in India; 19:00Z is 00:30 today.
    assert client.get("/api/v1/health/today", headers=india).json()["water_ml_total"] == 250


def test_habit_nudge_waits_for_local_evening(client, db_session):
    headers = register_and_login(client)
    client.patch("/api/v1/users/me/profile", json={"timezone": "Asia/Kolkata"}, headers=headers)
    client.post("/api/v1/habits", json={"title": "Read"}, headers=headers)
    user_id = uuid.UUID(client.get("/api/v1/users/me", headers=headers).json()["id"])
    day = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    at = lambda hour: notification_service.generate_for_user(db_session, user_id, now=day.replace(hour=hour))  # noqa: E731
    assert at(11) == []  # 16:30 in India
    assert len(at(13)) == 1  # 18:30 in India


def test_quiet_hours_are_local_hours(client):
    headers = register_and_login(client)
    client.patch("/api/v1/users/me/profile", json={"timezone": "Asia/Kolkata"}, headers=headers)
    client.patch(
        "/api/v1/notifications/preferences",
        json={"quiet_hours_start_hour": 22, "quiet_hours_end_hour": 7},
        headers=headers,
    )
    # 09:30 IST event, 3 hours' notice -> 06:30 IST -> quiet -> 07:00 IST = 01:30Z.
    target = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=4, minute=0, second=0, microsecond=0)
    client.post(
        "/api/v1/countdowns",
        json={"title": "Exam", "target_datetime": target.isoformat(), "notification_offsets_minutes": [180]},
        headers=headers,
    )
    [row] = client.get("/api/v1/notifications", headers=headers).json()
    assert row["trigger_at"][11:16] == "01:30"


def test_smoking_patterns_use_local_time_of_day(client, db_session):
    headers = register_and_login(client)
    client.patch("/api/v1/users/me/profile", json={"timezone": "Asia/Kolkata"}, headers=headers)
    base = datetime.now(timezone.utc).replace(hour=14, minute=0) - timedelta(days=5)  # 19:30 in India
    for n in range(3):
        client.post(
            "/api/v1/smoking/events",
            json={"trigger": "tea", "craving_intensity": 6, "outcome": "smoked",
                  "occurred_at": (base + timedelta(days=n)).isoformat()},
            headers=headers,
        )
    user_id = uuid.UUID(client.get("/api/v1/users/me", headers=headers).json()["id"])
    described = " ".join(p["description"] for p in smoking_service.detect_patterns(db_session, user_id))
    assert "evening" in described and "afternoon" not in described


def test_unknown_timezone_is_rejected(client):
    headers = register_and_login(client)
    for name in ("Mars/Olympus", "../etc/passwd", ""):
        response = client.patch("/api/v1/users/me/profile", json={"timezone": name}, headers=headers)
        assert response.status_code == 422, name


def test_streak_survives_until_the_day_is_over(client):
    headers = register_and_login(client)
    habit = client.post("/api/v1/habits", json={"title": "Read"}, headers=headers).json()
    today = datetime.now(timezone.utc).date()
    for days_ago in (1, 2):
        client.post(
            f"/api/v1/habits/{habit['id']}/logs",
            json={"completed_on": (today - timedelta(days=days_ago)).isoformat()},
            headers=headers,
        )
    # Not logged yet today: still a 2-day streak, not 0.
    assert client.get("/api/v1/habits", headers=headers).json()[0]["current_streak"] == 2


def test_day_bounds_handle_daylight_saving():
    tz = timeutils.zone_from_name("America/New_York")
    start, end = timeutils.local_day_bounds_utc(date(2027, 3, 14), tz)  # clocks go forward
    assert end - start == timedelta(hours=23)
