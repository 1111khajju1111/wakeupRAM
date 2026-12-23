import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.ai import ram_core
from app.services import memory_service
from tests.helpers import register_and_login


def _today():
    return datetime.now(timezone.utc).date().isoformat()


def _widget_headers(client, headers):
    body = client.post("/api/v1/widgets/session", headers=headers).json()
    return {"Authorization": f"Bearer {body['token']}"}


@pytest.fixture()
def app_headers(client):
    return register_and_login(client)


@pytest.fixture()
def widget(client, app_headers):
    return _widget_headers(client, app_headers)


def _summary(client, widget):
    response = client.get("/api/v1/widgets/summary", headers=widget)
    assert response.status_code == 200
    return response.json()


def test_new_account_shows_nothing_rather_than_samples(client, widget):
    body = _summary(client, widget)
    assert body["mission"] == {
        "title": None, "completed": False, "completed_tasks": 0, "total_tasks": 0,
        "progress_percent": 0, "streak_days": 0,
    }
    assert body["countdowns"] == []
    assert body["habits"] == {"items": [], "completed": 0, "total": 0, "percent": 0}
    health = body["health"]
    assert health["water_ml"] is health["workout_minutes"] is health["sleep_minutes"] is None
    assert health["goals_set"] == 0
    assert body["insight"] is None and body["insight_enabled"] is False


# ---- The credential ----


def test_widget_token_opens_nothing_but_the_widget_endpoints(client, widget):
    for path in ("/users/me", "/conversations", "/memories", "/finance/summary", "/widgets/preferences"):
        assert client.get(f"/api/v1{path}", headers=widget).status_code == 401, path


def test_app_token_and_missing_token_do_not_open_the_summary(client, app_headers):
    assert client.get("/api/v1/widgets/summary", headers=app_headers).status_code == 401
    assert client.get("/api/v1/widgets/summary").status_code == 401


def test_widget_token_dies_with_the_session(client, app_headers, widget):
    client.post("/api/v1/auth/logout", headers=app_headers)
    assert client.get("/api/v1/widgets/summary", headers=widget).status_code == 401


def test_issuing_again_replaces_the_old_token(client, app_headers, widget):
    newer = _widget_headers(client, app_headers)
    assert client.get("/api/v1/widgets/summary", headers=widget).status_code == 401
    assert client.get("/api/v1/widgets/summary", headers=newer).status_code == 200


def test_widget_token_survives_refresh_rotation(client, app_headers, widget):
    tokens = client.post(
        "/api/v1/auth/login", json={"email": "ram@example.com", "password": "strongpassword123"}
    ).json()
    mine = _widget_headers(client, {"Authorization": f"Bearer {tokens['access_token']}"})
    client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert client.get("/api/v1/widgets/summary", headers=mine).status_code == 200


def test_each_account_sees_only_its_own_data(client, app_headers, widget):
    other_app = register_and_login(client, email="other@example.com")
    other = _widget_headers(client, other_app)
    client.post(
        "/api/v1/tasks", json={"title": "Secret", "due_date": _today(), "is_daily_mission": True}, headers=app_headers
    )
    habit = client.post("/api/v1/habits", json={"title": "Mine"}, headers=app_headers).json()
    assert _summary(client, other)["mission"]["title"] is None
    response = client.post(
        f"/api/v1/widgets/habits/{habit['id']}/complete", json={"completed_on": _today()}, headers=other
    )
    assert response.status_code == 404


# ---- Contents ----


def test_mission_progress_and_streak(client, app_headers, widget):
    today = datetime.now(timezone.utc).date()
    for days_ago in (2, 1):
        task = client.post(
            "/api/v1/tasks",
            json={"title": "Old", "due_date": (today - timedelta(days=days_ago)).isoformat(), "is_daily_mission": True},
            headers=app_headers,
        ).json()
        client.post(f"/api/v1/tasks/{task['id']}/logs", json={"action": "completed"}, headers=app_headers)
    mission = client.post(
        "/api/v1/tasks", json={"title": "Ship it", "due_date": _today(), "is_daily_mission": True}, headers=app_headers
    ).json()
    client.post("/api/v1/tasks", json={"title": "Other", "due_date": _today()}, headers=app_headers)

    body = _summary(client, widget)["mission"]
    assert (body["title"], body["completed_tasks"], body["total_tasks"], body["streak_days"]) == ("Ship it", 0, 2, 2)
    client.post(f"/api/v1/tasks/{mission['id']}/logs", json={"action": "completed"}, headers=app_headers)
    body = _summary(client, widget)["mission"]
    assert (body["completed"], body["progress_percent"], body["streak_days"]) == (True, 50, 3)


def test_countdowns_are_upcoming_active_and_soonest_first(client, app_headers, widget):
    now = datetime.now(timezone.utc)
    add = lambda title, days: client.post(  # noqa: E731
        "/api/v1/countdowns",
        json={"title": title, "target_datetime": (now + timedelta(days=days)).isoformat()},
        headers=app_headers,
    ).json()
    add("Later", 9), add("Past", -1)
    soon, paused = add("Soon", 2), add("Paused", 1)
    client.patch(f"/api/v1/countdowns/{paused['id']}", json={"is_active": False}, headers=app_headers)
    assert [c["title"] for c in _summary(client, widget)["countdowns"]] == ["Soon", "Later"]
    client.delete(f"/api/v1/countdowns/{soon['id']}", headers=app_headers)
    assert [c["title"] for c in _summary(client, widget)["countdowns"]] == ["Later"]


def test_completing_a_habit_from_the_widget_is_idempotent(client, app_headers, widget):
    habit = client.post("/api/v1/habits", json={"title": "Read"}, headers=app_headers).json()
    client.post(f"/api/v1/habits/{habit['id']}/logs", json={"notes": "keep me"}, headers=app_headers)
    url = f"/api/v1/widgets/habits/{habit['id']}/complete"
    for _ in range(3):
        body = client.post(url, json={"completed_on": _today()}, headers=widget).json()
    assert body["habits"]["items"][0]["completed"] is True
    assert (body["habits"]["percent"], body["habits"]["items"][0]["streak_days"]) == (100, 1)
    log = client.post(f"/api/v1/habits/{habit['id']}/logs", json={"notes": "keep me"}, headers=app_headers).json()
    assert log["notes"] == "keep me"
    assert client.get("/api/v1/habits", headers=app_headers).json()[0]["completed_today"] is True


def test_widget_cannot_backfill_old_days(client, app_headers, widget):
    habit = client.post("/api/v1/habits", json={"title": "Read"}, headers=app_headers).json()
    url = f"/api/v1/widgets/habits/{habit['id']}/complete"
    today = datetime.now(timezone.utc).date()
    for offset, expected in ((1, 409), (-1, 200), (-2, 409)):
        day = (today + timedelta(days=offset)).isoformat()
        assert client.post(url, json={"completed_on": day}, headers=widget).status_code == expected


def test_retried_water_tap_is_logged_once(client, widget):
    body = {"amount_ml": 250, "request_id": str(uuid.uuid4())}
    client.post("/api/v1/widgets/water", json=body, headers=widget)
    assert client.post("/api/v1/widgets/water", json=body, headers=widget).json()["health"]["water_ml"] == 250
    body["request_id"] = str(uuid.uuid4())
    assert client.post("/api/v1/widgets/water", json=body, headers=widget).json()["health"]["water_ml"] == 500


def test_health_respects_disabled_categories_and_goals(client, app_headers, widget):
    client.post("/api/v1/health/water", json={"amount_ml": 2000}, headers=app_headers)
    client.post("/api/v1/health/sleep", json={"sleep_date": _today(), "duration_minutes": 300}, headers=app_headers)
    prefs = {"water_goal_ml": 2000, "sleep_goal_minutes": 420}
    assert client.patch("/api/v1/widgets/preferences", json=prefs, headers=app_headers).status_code == 200
    health = _summary(client, widget)["health"]
    assert (health["goals_met"], health["goals_set"], health["sleep_minutes"]) == (1, 2, 300)

    client.patch("/api/v1/widgets/preferences", json={"show_sleep": False}, headers=app_headers)
    health = _summary(client, widget)["health"]
    assert health["enabled"] == ["water", "workout"]
    assert health["sleep_minutes"] is None and health["sleep_goal_minutes"] is None
    assert (health["goals_met"], health["goals_set"]) == (1, 1)

    client.patch("/api/v1/widgets/preferences", json={"water_goal_ml": None}, headers=app_headers)
    assert _summary(client, widget)["health"]["goals_set"] == 0


# ---- Insight ----


def _habit_with_history(client, headers, db_session, done_days):
    from app.models.habit import Habit

    habit = client.post("/api/v1/habits", json={"title": "Read"}, headers=headers).json()
    db_session.get(Habit, uuid.UUID(habit["id"])).created_at -= timedelta(days=30)
    db_session.commit()
    today = datetime.now(timezone.utc).date()
    for day in range(1, done_days + 1):
        client.post(
            f"/api/v1/habits/{habit['id']}/logs",
            json={"completed_on": (today - timedelta(days=day)).isoformat()},
            headers=headers,
        )


def test_insight_needs_consent_then_states_a_count(client, app_headers, widget, db_session, monkeypatch):
    monkeypatch.setattr(ram_core, "get_provider", lambda: pytest.fail("a widget refresh must not call the AI"))
    _habit_with_history(client, app_headers, db_session, done_days=7)
    assert _summary(client, widget)["insight"] is None
    client.patch("/api/v1/widgets/preferences", json={"show_insight": True}, headers=app_headers)
    insight = _summary(client, widget)["insight"]
    assert insight["basis"] == "known" and insight["confidence_percent"] is None
    assert insight["observation"] == "Read: done 7 of the last 14 days it was due."
    assert _summary(client, widget)["insight"] == insight  # stable through the day


def test_insight_is_absent_without_enough_history(client, app_headers, widget):
    client.post("/api/v1/habits", json={"title": "New"}, headers=app_headers)
    client.patch("/api/v1/widgets/preferences", json={"show_insight": True}, headers=app_headers)
    body = _summary(client, widget)
    assert body["insight_enabled"] is True and body["insight"] is None


def test_inferred_patterns_need_their_own_opt_in_and_carry_confidence(client, app_headers, widget, db_session):
    user_id = uuid.UUID(client.get("/api/v1/users/me", headers=app_headers).json()["id"])
    memory_service.store_inferred_pattern(db_session, user_id, "Smoking has followed stress 4 times.", 0.75)
    memory_service.store_inferred_pattern(db_session, user_id, "A weak guess.", 0.4)
    client.patch("/api/v1/widgets/preferences", json={"show_insight": True}, headers=app_headers)
    assert _summary(client, widget)["insight"] is None
    client.patch("/api/v1/widgets/preferences", json={"show_sensitive_insight": True}, headers=app_headers)
    insight = _summary(client, widget)["insight"]
    assert (insight["basis"], insight["confidence_percent"]) == ("pattern", 75)
    assert "Smoking" in insight["observation"]
