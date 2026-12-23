from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from app.database.base import Base
from app.models.audit_log import AuditLog
from app.models.user import User
from app.services import email_service
from tests.helpers import register_and_login

PASSWORD = "strongpassword123"


def _fill_account(client, headers):
    """Writes at least one row to every user-owned table the API can reach."""
    post = lambda path, body: client.post(f"/api/v1{path}", json=body, headers=headers)  # noqa: E731
    now, today = datetime.now(timezone.utc), date.today().isoformat()
    goal = post("/goals", {"title": "Goal"}).json()
    task = post("/tasks", {"title": "Task", "goal_id": goal["id"], "due_date": today}).json()
    post(f"/tasks/{task['id']}/logs", {"action": "completed"})
    habit = post("/habits", {"title": "Habit"}).json()
    post(f"/habits/{habit['id']}/logs", {})
    post(f"/predictions/habit-adherence/{habit['id']}", {})
    risk = post("/predictions/smoking-risk", {"trigger": "stress", "craving_intensity": 5}).json()
    post(f"/predictions/{risk['id']}/feedback", {"actual_outcome": True})
    conversation = post("/conversations", {}).json()
    reply = post(f"/conversations/{conversation['id']}/messages", {"content": "hello"}).json()
    post(f"/conversations/messages/{reply['assistant_message']['id']}/report", {"reason": "inaccurate"})
    post("/memories", {"content": "Prefers mornings"})
    post("/health/diet", {"meal_type": "lunch", "description": "Rice"})
    post("/health/water", {"amount_ml": 250})
    post("/health/sleep", {"sleep_date": today, "duration_minutes": 420})
    post("/health/workouts", {"activity_type": "Run", "duration_minutes": 20})
    post("/health/mood", {"mood": "good"})
    post("/finance/income", {"source": "Job", "amount": 100, "received_at": today})
    post("/finance/expenses", {"category": "Food", "description": "Lunch", "amount": 5, "spent_at": today})
    post("/finance/budgets", {"category": "Food", "monthly_limit": 100})
    post("/finance/goals", {"title": "Save", "target_amount": 100})
    post("/smoking/events", {"trigger": "stress", "craving_intensity": 5, "outcome": "resisted"})
    post("/countdowns", {"title": "Exam", "target_datetime": (now + timedelta(days=3)).isoformat()})
    post("/calls", {})
    post("/widgets/session", {})
    client.get("/api/v1/widgets/preferences", headers=headers)
    post("/voice/commands", {"intent": "TIME_QUERY", "risk": "LOW", "outcome": "done", "source": "tap",
                             "speaker": "not_checked"})
    client.patch("/api/v1/voice/settings", json={"backup_nicknames": True}, headers=headers)
    client.patch("/api/v1/voice/nicknames", json={"nicknames": [{"kind": "contact", "nickname": "m", "target": "Amma"}]},
                 headers=headers)
    post("/notifications/reminders", {"title": "Call", "remind_at": (now + timedelta(days=1)).isoformat()})


def _rows_by_table(db, user_id):
    db.expire_all()
    return {
        table.name: db.execute(select(func.count()).select_from(table).where(table.c.user_id == user_id)).scalar_one()
        for table in Base.metadata.sorted_tables
        if "user_id" in table.c and table.name != "audit_logs"
    }


# Only filled by flows the API run above doesn't trigger.
NOT_EXERCISED = {"insight_events", "model_versions", "model_features", "one_time_tokens"}


def test_in_app_deletion_erases_every_owned_row_and_nobody_elses(client, db_session):
    mine = register_and_login(client)
    other = register_and_login(client, email="other@example.com")
    _fill_account(client, mine)
    _fill_account(client, other)
    users = {u.email: u.id for u in db_session.execute(select(User)).scalars()}
    before = _rows_by_table(db_session, users["ram@example.com"])
    assert {name for name, count in before.items() if count == 0} <= NOT_EXERCISED, before
    other_before = _rows_by_table(db_session, users["other@example.com"])

    assert client.post("/api/v1/users/me/delete", json={"password": PASSWORD}, headers=mine).status_code == 204

    assert set(_rows_by_table(db_session, users["ram@example.com"]).values()) == {0}
    assert _rows_by_table(db_session, users["other@example.com"]) == other_before
    assert client.get("/api/v1/users/me", headers=mine).status_code == 401
    login = client.post("/api/v1/auth/login", json={"email": "ram@example.com", "password": PASSWORD})
    assert login.status_code == 401


def test_deletion_needs_the_right_password(client):
    headers = register_and_login(client)
    assert client.post("/api/v1/users/me/delete", json={"password": "nope"}, headers=headers).status_code == 403
    assert client.get("/api/v1/users/me", headers=headers).status_code == 200


def test_audit_trail_survives_without_identifying_anyone(client, db_session):
    headers = register_and_login(client)
    user_id = db_session.execute(select(User.id)).scalar_one()
    client.post("/api/v1/users/me/delete", json={"password": PASSWORD}, headers=headers)
    db_session.expire_all()
    entries = db_session.execute(select(AuditLog)).scalars().all()
    assert "delete_account" in {e.action for e in entries}
    assert all(e.user_id is None and e.ip_address is None for e in entries)
    assert all(str(user_id) not in str(e.event_metadata) for e in entries)


@pytest.fixture()
def outbox(monkeypatch):
    sent = []
    monkeypatch.setattr(email_service, "is_configured", lambda: True)
    monkeypatch.setattr(email_service, "send", lambda *args: sent.append(args))
    return sent


def test_public_web_path_deletes_after_email_confirmation(client, outbox):
    headers = register_and_login(client)
    request = client.post("/api/v1/auth/account-deletion/request", json={"email": "ram@example.com"})
    assert request.status_code == 202
    assert client.get("/api/v1/users/me", headers=headers).status_code == 200  # not yet
    token = outbox[-1][2].split("#token=")[1].split()[0]
    assert client.post("/api/v1/auth/account-deletion/confirm", json={"token": token}).status_code == 200
    assert client.get("/api/v1/users/me", headers=headers).status_code == 401
    assert client.post("/api/v1/auth/account-deletion/confirm", json={"token": token}).status_code == 400
