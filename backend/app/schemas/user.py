import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.core.timeutils import is_valid_timezone


class ProfileRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    display_name: str | None
    preferred_language: str
    theme_preference: str
    timezone: str
    onboarding_completed: bool


class ProfileUpdate(BaseModel):
    display_name: str | None = Field(default=None, max_length=120)
    preferred_language: str | None = Field(default=None, pattern="^(en|te)$")
    theme_preference: str | None = Field(default=None, pattern="^(light|dark|system)$")
    timezone: str | None = Field(default=None, max_length=64)
    onboarding_completed: bool | None = None

    @field_validator("timezone")
    @classmethod
    def _known_timezone(cls, value: str | None) -> str | None:
        if value is not None and not is_valid_timezone(value):
            raise ValueError("Unknown IANA timezone")
        return value

    @field_validator("preferred_language", "theme_preference", "timezone", "onboarding_completed")
    @classmethod
    def _not_null(cls, value):
        # Omit a field to leave it alone; these columns can't be cleared.
        if value is None:
            raise ValueError("Cannot be null")
        return value


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: EmailStr
    is_active: bool
    is_verified: bool
    created_at: datetime
    profile: ProfileRead | None = None
