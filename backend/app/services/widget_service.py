"""
One read model for all five Android home-screen widgets, so a refresh costs a
single request however many are placed.

Nothing here calls an AI provider. The insight is chosen from data RAM Core
already has: the user's own habit logs, or patterns stored in memory.
"""
import uuid
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.timeutils import as_aware_utc, local_today, utcnow
from app.models.habit import Habit
from app.models.task import Task
from app.models.user import User
from app.models.widget import WidgetPreference
from app.schemas.widget import (
    CountdownWidgetItem,
    HabitsWidget,
    HabitWidgetItem,
    HealthWidget,
    InsightWidget,
    MissionWidget,
    WidgetPreferenceUpdate,
    WidgetSummary,
)
from app.services import countdown_service, habit_service, health_service, insight_service, task_service

MAX_COUNTDOWNS = 20


def get_preferences(db: Session, user_id: uuid.UUID) -> WidgetPreference:
    stmt = select(WidgetPreference).where(WidgetPreference.user_id == user_id)
    pref = db.execute(stmt).scalar_one_or_none()
    if pref is None:
        pref = WidgetPreference(user_id=user_id)
        db.add(pref)
        try:
            db.commit()
        except IntegrityError:  # app and widget asked at the same moment
            db.rollback()
            return db.execute(stmt).scalar_one()
        db.refresh(pref)
    return pref


def update_preferences(db: Session, user_id: uuid.UUID, payload: WidgetPreferenceUpdate) -> WidgetPreference:
    pref = get_preferences(db, user_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(pref, field, value)
    db.commit()
    db.refresh(pref)
    return pref


def _percent(part: int, whole: int) -> int:
    return round(100 * part / whole) if whole else 0


def mission_streak(db: Session, user_id: uuid.UUID, today: date) -> int:
    """Consecutive days ending today (or yesterday, while today's is still
    open) on which the day's mission was completed."""
    done = set(
        db.execute(
            select(Task.due_date).where(
                Task.user_id == user_id,
                Task.is_daily_mission.is_(True),
                Task.status == "completed",
                Task.due_date.between(today - timedelta(days=366), today),
            )
        ).scalars()
    )
    cursor = today if today in done else today - timedelta(days=1)
    streak = 0
    while cursor in done:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def _mission(db: Session, user_id: uuid.UUID, today: date) -> MissionWidget:
    tasks = task_service.list_tasks(db, user_id, due_date=today)
    mission = next((task for task in tasks if task.is_daily_mission), None)
    completed = sum(task.status == "completed" for task in tasks)
    return MissionWidget(
        title=mission.title if mission else None,
        completed=bool(mission and mission.status == "completed"),
        completed_tasks=completed,
        total_tasks=len(tasks),
        progress_percent=_percent(completed, len(tasks)),
        streak_days=mission_streak(db, user_id, today),
    )


def _habits(db: Session, habits: list[Habit], today: date) -> HabitsWidget:
    items = [
        HabitWidgetItem(
            id=habit.id,
            title=habit.title,
            completed=any(log.completed_on == today for log in habit.logs),
            streak_days=habit_service.calculate_current_streak(db, habit, today),
        )
        for habit in habits
        if habit_service.is_due_today(habit, today)
    ]
    done = sum(item.completed for item in items)
    # Open ones first: they're what the widget is for.
    items.sort(key=lambda item: item.completed)
    return HabitsWidget(items=items, completed=done, total=len(items), percent=_percent(done, len(items)))


def _health(db: Session, user_id: uuid.UUID, today: date, pref: WidgetPreference) -> HealthWidget:
    summary = health_service.get_today_summary(db, user_id, today)
    enabled = [
        name
        for name, on in (("water", pref.show_water), ("workout", pref.show_workout), ("sleep", pref.show_sleep))
        if on
    ]
    sleep_log = summary["last_night_sleep"]
    water = summary["water_ml_total"] or None
    workout = sum(w.duration_minutes for w in summary["workouts_today"]) or None
    sleep = sleep_log.duration_minutes if sleep_log else None

    values = {
        "water": (water, pref.water_goal_ml),
        "workout": (workout, pref.workout_goal_minutes),
        "sleep": (sleep, pref.sleep_goal_minutes),
    }
    shown = {name: values[name] if name in enabled else (None, None) for name in values}
    goals = [(value or 0, goal) for value, goal in shown.values() if goal is not None]
    return HealthWidget(
        enabled=enabled,
        water_ml=shown["water"][0],
        water_goal_ml=shown["water"][1],
        workout_minutes=shown["workout"][0],
        workout_goal_minutes=shown["workout"][1],
        sleep_minutes=shown["sleep"][0],
        sleep_goal_minutes=shown["sleep"][1],
        goals_met=sum(value >= goal for value, goal in goals),
        goals_set=len(goals),
    )


def _insight(
    db: Session, user_id: uuid.UUID, habits: list[Habit], today: date, pref: WidgetPreference, language: str
) -> InsightWidget | None:
    if not pref.show_insight:
        return None
    insight = insight_service.insight_for_today(
        db, user_id, habits, today, language, include_patterns=pref.show_sensitive_insight
    )
    if insight is None:
        return None
    return InsightWidget(
        basis=insight.basis,
        observation=insight.observation,
        suggestion=insight.suggestion,
        confidence_percent=insight.confidence_percent,
    )


def build_summary(db: Session, user: User) -> WidgetSummary:
    now = utcnow()
    today = local_today(db, user.id, now)
    language = user.profile.preferred_language if user.profile else "en"
    pref = get_preferences(db, user.id)
    habits = habit_service.list_habits(db, user.id, active_only=True)
    countdowns = [
        CountdownWidgetItem(
            id=item.id, title=item.title, target_datetime=as_aware_utc(item.target_datetime), priority=item.priority
        )
        for item in countdown_service.list_countdowns(db, user.id, active_only=True)
        if as_aware_utc(item.target_datetime) > now
    ]
    return WidgetSummary(
        user_id=user.id,
        generated_at=now,
        local_date=today,
        language=language,
        mission=_mission(db, user.id, today),
        countdowns=countdowns[:MAX_COUNTDOWNS],
        habits=_habits(db, habits, today),
        health=_health(db, user.id, today, pref),
        insight_enabled=pref.show_insight,
        insight=_insight(db, user.id, habits, today, pref, language),
    )
