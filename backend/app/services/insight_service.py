"""
One observation a day from the user's own records, with a suggestion.

No AI is called, and nothing is claimed that wasn't counted or isn't labelled
as a pattern. What is learnt is only which suggestions to keep making: each
one shown is remembered with whether it was followed and whether the user
called it helpful.
"""
import uuid
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.timeutils import as_aware_utc
from app.models.habit import Habit, HabitLog
from app.models.insight import InsightEvent
from app.services import habit_service, memory_service

WINDOW_DAYS = 14
LEARNING_DAYS = 60
# After "not helpful" the same suggestion stays away this long.
REST_DAYS = 30
MIN_PATTERN_CONFIDENCE = 0.6
# Shown this often without being followed: let it rest unless it's all there is.
MIN_SHOWN_TO_JUDGE = 4
POOR = 0.35

COPY = {
    "en": {
        "count": "{title}: done {done} of the last {due} days it was due.",
        "strong": "It's holding. Protect the time you do it.",
        "mixed": "Pick a fixed time for it today.",
        "weak": "Shrink it to two minutes and do that today.",
        "pattern": "Talk it through with Ram before the next time.",
    },
    "te": {
        "count": "{title}: చేయాల్సిన గత {due} రోజుల్లో {done} రోజులు చేశారు.",
        "strong": "బాగా సాగుతోంది. ఆ సమయాన్ని కాపాడుకోండి.",
        "mixed": "ఈరోజు దీనికి ఒక సమయం నిర్ణయించుకోండి.",
        "weak": "రెండు నిమిషాలకు తగ్గించి ఈరోజే చేయండి.",
        "pattern": "తదుపరిసారికి ముందు రామ్‌తో మాట్లాడండి.",
    },
}


class NotFoundError(Exception):
    pass


@dataclass(frozen=True)
class Insight:
    key: str
    basis: str  # known (counted) | pattern (inferred)
    observation: str
    suggestion: str
    confidence_percent: int | None  # null for "known": a count isn't a guess


def _habit_insights(db: Session, habits: list[Habit], today: date, copy: dict[str, str]) -> list[Insight]:
    """Plain counts from the user's own logs over the days a habit was due."""
    insights = []
    for habit in habits:
        created = as_aware_utc(habit.created_at).date()
        # Yesterday backwards: today isn't over, so it isn't a miss yet.
        due = [
            day
            for day in (today - timedelta(days=n) for n in range(1, WINDOW_DAYS + 1))
            if day >= created and habit_service.is_due_today(habit, day)
        ]
        if len(due) < 4:
            continue  # too little history to say anything about
        logged = set(
            db.execute(
                select(HabitLog.completed_on).where(HabitLog.habit_id == habit.id, HabitLog.completed_on.in_(due))
            ).scalars()
        )
        rate = len(logged) / len(due)
        insights.append(
            Insight(
                key=f"habit:{habit.id}",
                basis="known",
                observation=copy["count"].format(title=habit.title, done=len(logged), due=len(due)),
                suggestion=copy["strong" if rate >= 0.8 else "mixed" if rate >= 0.4 else "weak"],
                confidence_percent=None,
            )
        )
    return insights


def _pattern_insights(db: Session, user_id: uuid.UUID, copy: dict[str, str]) -> list[Insight]:
    return [
        Insight(
            key=f"pattern:{memory.id}",
            basis="pattern",
            observation=memory.content[:240],
            suggestion=copy["pattern"],
            confidence_percent=round(memory.confidence * 100),
        )
        for memory in memory_service.list_memories(db, user_id, category="behavior_pattern")
        if memory.confidence >= MIN_PATTERN_CONFIDENCE
    ]


def _record_outcomes(db: Session, events: list[InsightEvent], today: date) -> None:
    """Fills in, once the day is over, whether the suggested habit was done."""
    changed = False
    for event in events:
        if event.followed is not None or event.shown_on >= today or not event.key.startswith("habit:"):
            continue
        event.followed = (
            db.execute(
                select(HabitLog.id)
                .where(HabitLog.habit_id == uuid.UUID(event.key[6:]), HabitLog.completed_on == event.shown_on)
                .limit(1)
            ).first()
            is not None
        )
        changed = True
    if changed:
        db.commit()


def _worth(events: list[InsightEvent], today: date) -> float:
    """0..1, starting in the middle. The user's word counts three times."""
    good = bad = 0
    for event in events:
        if event.helpful is False and event.shown_on > today - timedelta(days=REST_DAYS):
            return 0.0
        if event.helpful is not None:
            good, bad = (good + 3, bad) if event.helpful else (good, bad + 3)
        if event.followed is not None:
            good, bad = (good + 1, bad) if event.followed else (good, bad + 1)
    if good + bad < MIN_SHOWN_TO_JUDGE:
        return 0.5
    return (good + 1) / (good + bad + 2)


def insight_for_today(
    db: Session, user_id: uuid.UUID, habits: list[Habit], today: date, language: str, *, include_patterns: bool
) -> Insight | None:
    """The same one all day, a different one tomorrow, skipping those that
    haven't helped. None when there's nothing worth saying."""
    copy = COPY.get(language, COPY["en"])
    candidates = _habit_insights(db, habits, today, copy)
    if include_patterns:
        candidates += _pattern_insights(db, user_id, copy)
    if not candidates:
        return None

    events = list(
        db.execute(
            select(InsightEvent)
            .where(InsightEvent.user_id == user_id, InsightEvent.shown_on > today - timedelta(days=LEARNING_DAYS))
            .order_by(InsightEvent.created_at)
        ).scalars()
    )
    _record_outcomes(db, events, today)
    shown_today = {event.key for event in events if event.shown_on == today and event.helpful is not False}
    for candidate in candidates:
        if candidate.key in shown_today:
            return candidate

    worth = {c.key: _worth([e for e in events if e.key == c.key], today) for c in candidates}
    allowed = [c for c in candidates if worth[c.key] > 0]
    good = [c for c in allowed if worth[c.key] >= POOR] or allowed
    if not good:
        return None
    chosen = good[today.toordinal() % len(good)]
    try:
        with db.begin_nested():
            db.add(InsightEvent(user_id=user_id, key=chosen.key, shown_on=today))
        db.commit()
    except IntegrityError:
        pass  # another request recorded it first
    return chosen


def give_feedback(db: Session, user_id: uuid.UUID, key: str, helpful: bool) -> None:
    event = db.execute(
        select(InsightEvent)
        .where(InsightEvent.user_id == user_id, InsightEvent.key == key)
        .order_by(InsightEvent.shown_on.desc())
        .limit(1)
    ).scalar_one_or_none()
    if event is None:
        raise NotFoundError("That insight wasn't shown")
    event.helpful = helpful
    db.commit()
