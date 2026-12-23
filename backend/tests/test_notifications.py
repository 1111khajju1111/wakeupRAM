import uuid
from datetime import datetime, timedelta, timezone

from app.services import notification_service
from tests.helpers import register_and_login


def _get_user_id(client, headers):
    return uuid.UUID(client.get("/api/v1/users/me", headers=headers).json()["id"])


def _create_countdown(client, headers, **overrides):
    payload = {
        "title": "Board exam",
        "target_datetime": (datetime.now(timezone.utc) + timedelta(days=5)).isoformat(),
    }
    payload.update(overrides)
    return client.post("/api/v1/countdowns", json=payload, headers=headers)


def test_preferences_have_sane_defaults(client):
    headers = register_and_login(client)

    response = client.get("/api/v1/notifications/preferences", headers=headers)
    assert response.status_code == 200
    body = response.json()
    assert body["max_per_day"] == 6
    assert body["quiet_hours_start_hour"] is None
    assert body["quiet_hours_end_hour"] is None
    assert all(body["enabled_types"].values())


def test_update_preferences(client):
    headers = register_and_login(client)

    response = client.patch(
        "/api/v1/notifications/preferences",
        json={"max_per_day": 3, "quiet_hours_start_hour": 22, "quiet_hours_end_hour": 7},
        headers=headers,
    )
    assert response.status_code == 200
    body = response.json()
    assert body["max_per_day"] == 3
    assert body["quiet_hours_start_hour"] == 22
    assert body["quiet_hours_end_hour"] == 7


def test_disabling_a_type_is_rejected_for_unknown_keys(client):
    headers = register_and_login(client)

    response = client.patch(
        "/api/v1/notifications/preferences", json={"enabled_types": {"not_a_real_type": False}}, headers=headers
    )
    assert response.status_code == 422


def test_no_notifications_exist_until_something_triggers_them(client):
    headers = register_and_login(client)

    assert client.get("/api/v1/notifications", headers=headers).json() == []


def test_refresh_generates_a_deadline_notification_once_offset_threshold_reached(client):
    headers = register_and_login(client)
    # Target 30 minutes away with a 60-minute offset: the threshold
    # (target - 60min) is already in the past, so this should fire now.
    target = datetime.now(timezone.utc) + timedelta(minutes=30)
    _create_countdown(
        client, headers, title="Submission deadline", target_datetime=target.isoformat(),
        notification_offsets_minutes=[60],
    )

    response = client.post("/api/v1/notifications/refresh", headers=headers)
    assert response.status_code == 200
    created = response.json()
    assert len(created) == 1
    assert created[0]["type"] == "deadline"
    assert "Submission deadline" in created[0]["body"]
    assert created[0]["status"] == "pending"


def test_refresh_does_not_fire_before_the_offset_threshold(client):
    headers = register_and_login(client)
    # Target 3 days away with only a 60-minute offset: nowhere near due.
    target = datetime.now(timezone.utc) + timedelta(days=3)
    _create_countdown(
        client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60]
    )

    response = client.post("/api/v1/notifications/refresh", headers=headers)
    assert response.json() == []


def test_refresh_is_idempotent_thanks_to_dedupe_key(client):
    headers = register_and_login(client)
    target = datetime.now(timezone.utc) + timedelta(minutes=10)
    _create_countdown(client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60])

    first = client.post("/api/v1/notifications/refresh", headers=headers).json()
    second = client.post("/api/v1/notifications/refresh", headers=headers).json()

    assert len(first) == 1
    assert second == []  # already generated — no duplicate
    assert len(client.get("/api/v1/notifications", headers=headers).json()) == 1


def test_disabled_type_never_generates_notifications(client):
    headers = register_and_login(client)
    client.patch(
        "/api/v1/notifications/preferences", json={"enabled_types": {"deadline": False}}, headers=headers
    )
    target = datetime.now(timezone.utc) + timedelta(minutes=10)
    _create_countdown(client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60])

    response = client.post("/api/v1/notifications/refresh", headers=headers)
    assert response.json() == []


def test_daily_cap_limits_how_many_notifications_are_created(client):
    headers = register_and_login(client)
    client.patch("/api/v1/notifications/preferences", json={"max_per_day": 1}, headers=headers)

    target = datetime.now(timezone.utc) + timedelta(minutes=10)
    for i in range(3):
        _create_countdown(
            client, headers, title=f"Deadline {i}", target_datetime=target.isoformat(),
            notification_offsets_minutes=[60],
        )

    created = client.post("/api/v1/notifications/refresh", headers=headers).json()
    assert len(created) == 1


def test_dismiss_is_a_final_state(client):
    headers = register_and_login(client)
    target = datetime.now(timezone.utc) + timedelta(minutes=10)
    _create_countdown(client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60])
    notification_id = client.post("/api/v1/notifications/refresh", headers=headers).json()[0]["id"]

    dismiss = client.patch(
        f"/api/v1/notifications/{notification_id}", json={"status": "dismissed"}, headers=headers
    )
    assert dismiss.status_code == 200

    second_attempt = client.patch(
        f"/api/v1/notifications/{notification_id}", json={"status": "actioned"}, headers=headers
    )
    assert second_attempt.status_code == 409


def test_habit_intervention_fires_only_past_the_risk_hour(client, db_session):
    headers = register_and_login(client)
    user_id = _get_user_id(client, headers)
    client.post("/api/v1/habits", json={"title": "Evening reading", "frequency": "daily"}, headers=headers)

    morning = datetime.now(timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
    evening = datetime.now(timezone.utc).replace(hour=20, minute=0, second=0, microsecond=0)

    assert notification_service.generate_for_user(db_session, user_id, now=morning) == []
    created = notification_service.generate_for_user(db_session, user_id, now=evening)
    assert len(created) == 1
    assert created[0].type == "habit_intervention"


def test_habit_intervention_does_not_fire_once_logged(client, db_session):
    headers = register_and_login(client)
    user_id = _get_user_id(client, headers)
    habit_id = client.post(
        "/api/v1/habits", json={"title": "Evening reading", "frequency": "daily"}, headers=headers
    ).json()["id"]
    client.post(f"/api/v1/habits/{habit_id}/logs", json={}, headers=headers)

    evening = datetime.now(timezone.utc).replace(hour=20, minute=0, second=0, microsecond=0)
    assert notification_service.generate_for_user(db_session, user_id, now=evening) == []


def _quiet_22_to_7(client, headers):
    client.patch(
        "/api/v1/notifications/preferences",
        json={"quiet_hours_start_hour": 22, "quiet_hours_end_hour": 7},
        headers=headers,
    )


def _in_two_days(hour, minute=0):
    day = datetime.now(timezone.utc) + timedelta(days=2)
    return day.replace(hour=hour, minute=minute, second=0, microsecond=0)


def _parse(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).replace(tzinfo=timezone.utc)


def test_quiet_hours_defers_trigger_time_rather_than_dropping_it(client):
    headers = register_and_login(client)
    _quiet_22_to_7(client, headers)
    # 10:00 event, 11 hours' notice -> 23:00, which is quiet -> 07:00.
    _create_countdown(
        client, headers, target_datetime=_in_two_days(10).isoformat(), notification_offsets_minutes=[660]
    )
    [reminder] = client.get("/api/v1/notifications", headers=headers).json()
    assert _parse(reminder["trigger_at"]) == _in_two_days(7)
    assert "3 hours away" in reminder["body"]  # true at 07:00, not the configured 11


def test_reminder_moves_before_quiet_hours_when_deferring_would_miss_the_event(client):
    headers = register_and_login(client)
    _quiet_22_to_7(client, headers)
    # 06:00 exam, one hour's notice: 07:00 would be after the exam.
    target = _in_two_days(6)
    _create_countdown(client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60])
    [reminder] = client.get("/api/v1/notifications", headers=headers).json()
    assert _parse(reminder["trigger_at"]) == target - timedelta(hours=8, minutes=1)


def test_engine_defers_a_nudge_that_comes_due_in_quiet_hours(client, db_session):
    headers = register_and_login(client)
    user_id = _get_user_id(client, headers)
    _quiet_22_to_7(client, headers)
    client.post("/api/v1/habits", json={"title": "Evening reading"}, headers=headers)
    late = datetime.now(timezone.utc).replace(hour=23, minute=0, second=0, microsecond=0)
    [created] = notification_service.generate_for_user(db_session, user_id, now=late)
    assert created.trigger_at.hour == 7


# ---- Countdown reminder lifecycle ----


def _pending(client, headers):
    return client.get("/api/v1/notifications?status=pending", headers=headers).json()


def test_creating_a_countdown_writes_future_reminders_immediately(client):
    headers = register_and_login(client)
    _create_countdown(client, headers)  # in 5 days, default offsets: 1 day and 1 hour
    pending = _pending(client, headers)
    assert len(pending) == 2
    assert all(_parse(n["trigger_at"]) > datetime.now(timezone.utc) for n in pending)
    assert {n["body"] for n in pending} == {'"Board exam" is 1 day away.', '"Board exam" is 1 hour away.'}


def test_editing_the_time_cancels_old_reminders_and_schedules_new_ones(client):
    headers = register_and_login(client)
    countdown = _create_countdown(client, headers).json()
    before = {n["id"] for n in _pending(client, headers)}
    # Same day, different hour: must still count as a change.
    moved = _parse(countdown["target_datetime"]) + timedelta(hours=1)
    client.patch(
        f"/api/v1/countdowns/{countdown['id']}", json={"target_datetime": moved.isoformat()}, headers=headers
    )
    after = _pending(client, headers)
    assert len(after) == 2
    assert before.isdisjoint(n["id"] for n in after)
    assert {_parse(n["trigger_at"]) for n in after} == {moved - timedelta(days=1), moved - timedelta(hours=1)}


def test_editing_the_time_back_revives_rather_than_duplicates(client):
    headers = register_and_login(client)
    countdown = _create_countdown(client, headers).json()
    url, original = f"/api/v1/countdowns/{countdown['id']}", countdown["target_datetime"]
    before = {n["id"] for n in _pending(client, headers)}
    later = (_parse(original) + timedelta(hours=1)).isoformat()
    client.patch(url, json={"target_datetime": later}, headers=headers)
    client.patch(url, json={"target_datetime": _parse(original).isoformat()}, headers=headers)
    assert {n["id"] for n in _pending(client, headers)} == before


def test_renaming_updates_pending_reminder_text(client):
    headers = register_and_login(client)
    countdown = _create_countdown(client, headers).json()
    client.patch(f"/api/v1/countdowns/{countdown['id']}", json={"title": "Final exam"}, headers=headers)
    assert {n["title"] for n in _pending(client, headers)} == {"Final exam"}


def test_pausing_and_deleting_cancel_pending_reminders(client):
    headers = register_and_login(client)
    url = f"/api/v1/countdowns/{_create_countdown(client, headers).json()['id']}"
    client.patch(url, json={"is_active": False}, headers=headers)
    assert _pending(client, headers) == []
    client.patch(url, json={"is_active": True}, headers=headers)
    assert len(_pending(client, headers)) == 2
    assert client.delete(url, headers=headers).status_code == 204
    assert _pending(client, headers) == []


def test_turning_deadline_reminders_off_and_on(client):
    headers = register_and_login(client)
    _create_countdown(client, headers)
    url = "/api/v1/notifications/preferences"
    client.patch(url, json={"enabled_types": {"deadline": False}}, headers=headers)
    assert _pending(client, headers) == []
    client.patch(url, json={"enabled_types": {"deadline": True}}, headers=headers)
    assert len(_pending(client, headers)) == 2


def test_refresh_does_not_duplicate_a_scheduled_reminder_once_it_is_due(client, db_session):
    headers = register_and_login(client)
    user_id = _get_user_id(client, headers)
    target = datetime.now(timezone.utc) + timedelta(hours=2)
    _create_countdown(client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60])
    assert notification_service.generate_for_user(db_session, user_id, now=target - timedelta(minutes=30)) == []


def test_no_reminder_for_an_event_long_past(client, db_session):
    headers = register_and_login(client)
    user_id = _get_user_id(client, headers)
    target = datetime.now(timezone.utc) - timedelta(days=3)
    _create_countdown(client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60])
    assert notification_service.generate_for_user(db_session, user_id) == []


def test_future_reminders_do_not_use_up_todays_quota(client, db_session):
    headers = register_and_login(client)
    user_id = _get_user_id(client, headers)
    client.patch("/api/v1/notifications/preferences", json={"max_per_day": 1}, headers=headers)
    _create_countdown(client, headers)  # two rows, both days away
    client.post("/api/v1/habits", json={"title": "Read"}, headers=headers)
    evening = datetime.now(timezone.utc).replace(hour=20, minute=0, second=0, microsecond=0)
    assert len(notification_service.generate_for_user(db_session, user_id, now=evening)) == 1


def test_stale_pending_notifications_expire(client, db_session):
    headers = register_and_login(client)
    user_id = _get_user_id(client, headers)
    target = datetime.now(timezone.utc) + timedelta(minutes=30)
    _create_countdown(client, headers, target_datetime=target.isoformat(), notification_offsets_minutes=[60])
    client.post("/api/v1/notifications/refresh", headers=headers)
    assert notification_service.expire_stale(db_session, user_id) == 0
    assert notification_service.expire_stale(db_session, user_id, now=target + timedelta(days=2)) == 1
    [row] = client.get("/api/v1/notifications", headers=headers).json()
    assert row["status"] == "expired"
    late = client.patch(f"/api/v1/notifications/{row['id']}", json={"status": "delivered"}, headers=headers)
    assert late.status_code == 409


def test_a_time_without_a_zone_is_rejected(client):
    headers = register_and_login(client)
    assert _create_countdown(client, headers, target_datetime="2030-01-01T10:00:00").status_code == 422


def test_user_cannot_access_another_users_notifications(client):
    headers_a = register_and_login(client, email="a@example.com")
    headers_b = register_and_login(client, email="b@example.com")

    target = datetime.now(timezone.utc) + timedelta(minutes=10)
    _create_countdown(client, headers_a, target_datetime=target.isoformat(), notification_offsets_minutes=[60])
    notification_id = client.post("/api/v1/notifications/refresh", headers=headers_a).json()[0]["id"]

    assert client.get("/api/v1/notifications", headers=headers_b).json() == []

    response = client.patch(
        f"/api/v1/notifications/{notification_id}", json={"status": "dismissed"}, headers=headers_b
    )
    assert response.status_code == 404
