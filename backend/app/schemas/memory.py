import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class MemoryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    category: str
    content: str
    source: str
    confidence: float
    relevance: float
    status: str
    last_used_at: datetime | None
    created_at: datetime


class MemoryUpdate(BaseModel):
    content: str = Field(min_length=1, max_length=500, pattern=r"\S")


class MemoryCreate(BaseModel):
    content: str = Field(min_length=1, max_length=500, pattern=r"\S")
    category: str = Field(default="fact", pattern="^(fact|preference|goal_context|habit_context|lesson|context)$")
