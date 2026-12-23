import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator


class WidgetPreferenceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    show_water: bool
    show_workout: bool
    show_sleep: bool
    show_insight: bool
    show_sensitive_insight: bool
    water_goal_ml: int | None
    workout_goal_minutes: int | None
    sleep_goal_minutes: int | None


class WidgetPreferenceUpdate(BaseModel):
    show_water: bool | None = None
    show_workout: bool | None = None
    show_sleep: bool | None = None
    show_insight: bool | None = None
    show_sensitive_insight: bool | None = None
    # Send null to clear a goal.
    water_goal_ml: int | None = Field(default=None, ge=250, le=10000)
    workout_goal_minutes: int | None = Field(default=None, ge=1, le=600)
    sleep_goal_minutes: int | None = Field(default=None, ge=60, le=960)

    @field_validator("show_water", "show_workout", "show_sleep", "show_insight", "show_sensitive_insight")
    @classmethod
    def _not_null(cls, value):
        if value is None:
            raise ValueError("Cannot be null")
        return value


class WidgetSession(BaseModel):
    token: str
    user_id: uuid.UUID


class MissionWidget(BaseModel):
    title: str | None
    completed: bool
    completed_tasks: int
    total_tasks: int
    progress_percent: int
    streak_days: int


class CountdownWidgetItem(BaseModel):
    id: uuid.UUID
    title: str
    target_datetime: datetime
    priority: str


class HabitWidgetItem(BaseModel):
    id: uuid.UUID
    title: str
    completed: bool
    streak_days: int


class HabitsWidget(BaseModel):
    items: list[HabitWidgetItem]
    completed: int
    total: int
    percent: int


class HealthWidget(BaseModel):
    """A category is null when the user turned it off or has logged nothing,
    and `enabled` says which of the two it is."""

    enabled: list[str]
    water_ml: int | None
    water_goal_ml: int | None
    workout_minutes: int | None
    workout_goal_minutes: int | None
    sleep_minutes: int | None
    sleep_goal_minutes: int | None
    goals_met: int
    goals_set: int


class InsightWidget(BaseModel):
    basis: str  # "known" (counted from the user's logs) | "pattern" (inferred)
    observation: str
    suggestion: str
    confidence_percent: int | None  # null for "known": a count isn't a guess


class WidgetSummary(BaseModel):
    user_id: uuid.UUID
    generated_at: datetime
    local_date: date
    language: str
    mission: MissionWidget
    countdowns: list[CountdownWidgetItem]
    habits: HabitsWidget
    health: HealthWidget
    insight_enabled: bool
    insight: InsightWidget | None


class WidgetWaterCreate(BaseModel):
    amount_ml: int = Field(gt=0, le=2000)
    request_id: str = Field(min_length=8, max_length=64)


class WidgetHabitComplete(BaseModel):
    # The day the widget was showing, so a tap queued offline before midnight
    # is not credited to the next day.
    completed_on: date
