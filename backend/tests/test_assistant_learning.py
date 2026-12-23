"""What Ram learns and keeps: memories chosen for a message, suggestions that
helped, reminders, nicknames, and saves that happen once."""
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.habit import Habit, HabitLog
from app.models.insight import InsightEvent
from app.models.memory import Memory
from app.models.user import User
from app.services import insight_service, memory_service, notification_service
from tests.helpers import register_and_login

A = "/api/v1"
KEY = {"Idempotency-Key": "phone-123456"}


@pytest.fixture()
def headers(client):
    return register_and_login(client)


@pytest.fixture()
def user_id(headers, db_session):
    return db_session.execute(select(User.id)).scalar_one()


# ---- Saving once ----

def test_the_same_key_saves_once(client, headers):
    today = date.today().isoformat()
    expense = {"category": "Food", "description": "Lunch", "amount": 250, "spent_at": today}
    soon = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    for path, listing, body in (
        ("/finance/expenses", "/finance/expenses", expense),
        ("/tasks", "/tasks", {"title": "Record", "due_date": today}),
        ("/notifications/reminders", "/notifications?status=pending", {"title": "Call", "remind_at": soon}),
    ):
        replies = [client.post(A + path, json=body, headers={**headers, **KEY}) for _ in range(3)]
        assert {r.status_code for r in replies} == {201}, path
        assert len({r.json()["id"] for r in replies}) == 1
        assert len(client.get(A + listing, headers=headers).json()) == 1
        client.post(A + path, json=body, headers=headers)  # no key: a second, separate one
        assert len(client.get(A + listing, headers=headers).json()) == 2


def test_a_key_never_reaches_another_account(client, headers):
    other = register_and_login(client, email="other@example.com")
    one = client.post(f"{A}/tasks", json={"title": "Mine"}, headers={**headers, **KEY}).json()
    two = client.post(f"{A}/tasks", json={"title": "Theirs"}, headers={**other, **KEY}).json()
    assert one["id"] != two["id"] and two["title"] == "Theirs"
    assert client.post(f"{A}/tasks", json={"title": "x"}, headers={**headers, "Idempotency-Key": "short"}).status_code == 422


# ---- Reminders ----

def test_reminder_keeps_its_exact_time(client, headers, user_id, db_session):
    client.patch(f"{A}/notifications/preferences", headers=headers,
                 json={"quiet_hours_start_hour": 0, "quiet_hours_end_hour": 23, "max_per_day": 1})
    at = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(hours=2)
    made = client.post(f"{A}/notifications/reminders", json={"title": " Call Ravi ", "remind_at": at.isoformat()}, headers=headers).json()
    assert made["title"] == "Call Ravi" and made["source_type"] == "reminder"
    assert datetime.fromisoformat(made["trigger_at"].replace("Z", "+00:00")).replace(tzinfo=timezone.utc) == at
    # It survives the regular refresh and doesn't use up the day's quota.
    client.post(f"{A}/notifications/refresh", headers=headers)
    assert [n["status"] for n in client.get(f"{A}/notifications", headers=headers).json()] == ["pending"]
    pref = notification_service.get_preferences(db_session, user_id)
    assert pref.max_per_day == 1
    past = (at - timedelta(days=1)).isoformat()
    assert client.post(f"{A}/notifications/reminders", json={"title": "x", "remind_at": past}, headers=headers).status_code == 422
    assert client.post(f"{A}/notifications/reminders", json={"title": "x", "remind_at": "2030-01-01T10:00:00"}, headers=headers).status_code == 422


# ---- Memory ----

def test_memories_about_the_message_come_first(user_id, db_session):
    for i in range(30):
        memory_service.store_user_stated_fact(db_session, user_id, "fact", f"Likes song number {i}")
    memory_service.store_extracted_memory(db_session, user_id, "fact", "Final exam in machine learning is in March", 0.6)
    memory_service.store_user_stated_fact(db_session, user_id, "fact", "పరీక్ష మార్చిలో ఉంది")
    find = lambda about: [m.content for m in memory_service.retrieve_for_prompt(db_session, user_id, 3, about=about)]  # noqa: E731
    assert find("How should I prepare for my exams?")[0].startswith("Final exam")
    assert find("నా పరీక్ష ఎప్పుడు?")[0] == "పరీక్ష మార్చిలో ఉంది"
    assert len(find("")) == 3


def test_using_a_memory_is_not_changing_it(user_id, db_session):
    memory = memory_service.store_user_stated_fact(db_session, user_id, "fact", "Trains at six")
    other = memory_service.store_user_stated_fact(db_session, user_id, "fact", "Drinks tea")
    before, used = memory.updated_at, memory.last_used_at
    for _ in range(3):
        memory_service.retrieve_for_prompt(db_session, user_id, 5, about="when do I train")
    db_session.expire_all()
    row = db_session.get(Memory, memory.id)
    assert row.updated_at == before and row.last_used_at > used
    assert row.relevance > 0.5 > db_session.get(Memory, other.id).relevance


# ---- Suggestions ----

@pytest.fixture()
def habits(user_id, db_session):
    today = date.today()
    made = []
    for title in ("Walk", "Read"):
        habit = Habit(user_id=user_id, title=title, frequency="daily")
        habit.created_at = datetime.now(timezone.utc) - timedelta(days=30)
        db_session.add(habit)
        db_session.flush()
        db_session.add(HabitLog(habit_id=habit.id, user_id=user_id, completed_on=today - timedelta(days=1)))
        made.append(habit)
    db_session.commit()
    return made


def _show(db, user_id, habits, day):
    found = insight_service.insight_for_today(db, user_id, habits, day, "en", include_patterns=True)
    return found and found.key


def test_insight_stays_all_day_and_changes_tomorrow(user_id, db_session, habits):
    today = date.today()
    first = _show(db_session, user_id, habits, today)
    assert _show(db_session, user_id, habits, today) == first
    assert _show(db_session, user_id, habits, today + timedelta(days=1)) != first
    assert len(db_session.execute(select(InsightEvent)).scalars().all()) == 2


def test_not_helpful_stops_a_suggestion(client, headers, user_id, db_session, habits):
    shown = client.get(f"{A}/insights/today", headers=headers).json()
    assert shown["basis"] == "known" and shown["confidence_percent"] is None
    assert client.post(f"{A}/insights/feedback", json={"key": shown["key"], "helpful": False}, headers=headers).status_code == 204
    today = date.today()
    later = {_show(db_session, user_id, habits, today + timedelta(days=n)) for n in range(0, 10)}
    assert shown["key"] not in later and len(later) == 1
    other = register_and_login(client, email="other@example.com")
    assert client.post(f"{A}/insights/feedback", json={"key": shown["key"], "helpful": True}, headers=other).status_code == 404


def test_outcomes_are_learnt_from_the_log(user_id, db_session, habits):
    walk, read = habits
    start = date.today() - timedelta(days=12)
    for n in range(10):
        day = start + timedelta(days=n)
        for habit in habits:
            db_session.add(InsightEvent(user_id=user_id, key=f"habit:{habit.id}", shown_on=day))
        if day != date.today() - timedelta(days=1):
            db_session.add(HabitLog(habit_id=walk.id, user_id=user_id, completed_on=day))
    db_session.commit()
    keys = {_show(db_session, user_id, habits, date.today() + timedelta(days=n)) for n in range(4)}
    assert keys == {f"habit:{walk.id}"}  # Read was suggested ten times and never done
    followed = {e.key: e.followed for e in db_session.execute(select(InsightEvent).where(InsightEvent.shown_on == start)).scalars()}
    assert followed == {f"habit:{walk.id}": True, f"habit:{read.id}": False}


# ---- Nicknames ----

def test_nicknames_are_backed_up_only_by_choice(client, headers):
    body = {"nicknames": [{"kind": "contact", "nickname": "mummy", "target": "Amma"},
                          {"kind": "contact", "nickname": "Mummy", "target": "Amma Home"},
                          {"kind": "app", "nickname": "songs", "target": "YT Music"}]}
    assert client.patch(f"{A}/voice/nicknames", json=body, headers=headers).status_code == 403
    client.patch(f"{A}/voice/settings", json={"backup_nicknames": True}, headers=headers)
    saved = client.patch(f"{A}/voice/nicknames", json=body, headers=headers).json()
    assert [(n["kind"], n["target"]) for n in saved] == [("app", "YT Music"), ("contact", "Amma Home")]
    assert client.patch(f"{A}/voice/nicknames", json={"nicknames": [{**body["nicknames"][0], "number": "+91"}]}, headers=headers).status_code == 422
    other = register_and_login(client, email="other@example.com")
    assert client.get(f"{A}/voice/nicknames", headers=other).json() == []
    client.patch(f"{A}/voice/settings", json={"backup_nicknames": False}, headers=headers)
    assert client.get(f"{A}/voice/nicknames", headers=headers).json() == []
