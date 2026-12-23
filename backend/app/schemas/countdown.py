import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field, field_validator

from app.models.countdown import DEFAULT_NOTIFICATION_OFFSETS_MINUTES

PRIORITY_PATTERN = "^(low|medium|high)$"
REPEAT_RULE_PATTERN = "^(none|daily|weekly|monthly|yearly)$"

MAX_OFFSET_MINUTES = 60 * 24 * 365


def _check_offsets(value: list[int]) -> list[int]:
    if any(offset < 0 or offset > MAX_OFFSET_MINUTES for offset in value):
        raise ValueError("Reminder offsets must be between 0 and 525600 minutes")
    return sorted(set(value), reverse=True)


Offsets = Annotated[list[int], Field(max_length=10), AfterValidator(_check_offsets)]


class CountdownCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    target_datetime: AwareDatetime  # a naive time would be silently read as UTC
    category: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=4000)
    priority: str = Field(default="medium", pattern=PRIORITY_PATTERN)
    repeat_rule: str = Field(default="none", pattern=REPEAT_RULE_PATTERN)
    notification_offsets_minutes: Offsets = Field(
        default_factory=lambda: list(DEFAULT_NOTIFICATION_OFFSETS_MINUTES)
    )


class CountdownUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    target_datetime: AwareDatetime | None = None
    category: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=4000)
    priority: str | None = Field(default=None, pattern=PRIORITY_PATTERN)
    repeat_rule: str | None = Field(default=None, pattern=REPEAT_RULE_PATTERN)
    notification_offsets_minutes: Offsets | None = None
    is_active: bool | None = None

    @field_validator(
        "title", "target_datetime", "priority", "repeat_rule", "notification_offsets_minutes", "is_active"
    )
    @classmethod
    def _not_null(cls, value):
        if value is None:
            raise ValueError("Cannot be null")
        return value


class CountdownRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    target_datetime: datetime
    category: str | None
    notes: str | None
    priority: str
    repeat_rule: str
    notification_offsets_minutes: list[int]
    is_active: bool
    created_at: datetime
    updated_at: datetime
