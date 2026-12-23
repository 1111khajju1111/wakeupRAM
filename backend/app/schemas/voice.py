import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.ai.intents import Intent

Language = Literal["en", "te", "mixed"]


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=6000)
    language: Language = "en"
    speed: float = Field(default=1.0, ge=0.7, le=1.4)


class Transcript(BaseModel):
    text: str
    # 0..1 from the recogniser, not a probability of being right. `unclear`
    # means: ask before acting on it.
    confidence: float
    unclear: bool


class InterpretRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000, pattern=r"\S")


class VoiceSettingsRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    speech_language: Language
    reply_language: Literal["auto", "en", "te", "mixed"]
    speaking_speed: float
    speaking_volume: float
    music_app: str | None
    favourite_playlist: str | None
    weather_place: str | None
    backup_nicknames: bool
    online_recognition: bool
    history_enabled: bool
    history_days: int


class VoiceSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    speech_language: Language | None = None
    reply_language: Literal["auto", "en", "te", "mixed"] | None = None
    speaking_speed: float | None = Field(default=None, ge=0.7, le=1.4)
    speaking_volume: float | None = Field(default=None, ge=0.1, le=1.0)
    music_app: str | None = Field(default=None, max_length=60)
    favourite_playlist: str | None = Field(default=None, max_length=120)
    weather_place: str | None = Field(default=None, max_length=120)
    backup_nicknames: bool | None = None
    online_recognition: bool | None = None
    history_enabled: bool | None = None
    history_days: int | None = Field(default=None, ge=1, le=365)


class VoiceCommandCreate(BaseModel):
    # forbid: a client bug must not be able to put the spoken words in here.
    model_config = ConfigDict(extra="forbid")

    intent: Intent
    risk: Literal["LOW", "MEDIUM", "HIGH"]
    # "opened": handed to another app, which has to finish it.
    outcome: Literal["done", "opened", "failed", "cancelled", "refused"]
    source: Literal["wake", "tap", "typed"]
    speaker: Literal["verified", "unknown", "not_enrolled", "replayed", "device_unlock", "not_checked"]


class VoiceCommandRead(VoiceCommandCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: datetime


class WeatherRead(BaseModel):
    place: str
    temperature_c: float
    condition: str
    today_min_c: float
    today_max_c: float
    rain_chance_percent: int | None
    tomorrow_min_c: float
    tomorrow_max_c: float
    tomorrow_rain_chance_percent: int | None
    observed_at: str


class Nickname(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid", str_strip_whitespace=True)

    kind: Literal["contact", "app"]
    nickname: str = Field(min_length=1, max_length=80)
    target: str = Field(min_length=1, max_length=120)


class NicknameList(BaseModel):
    nicknames: list[Nickname] = Field(max_length=300)
