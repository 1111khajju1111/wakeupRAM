"""
Saving once, however often the request arrives.

A phone that loses its connection can't tell whether a save went through. It
sends the same `Idempotency-Key` again, and gets the row made the first time.
The row's own id is derived from the key, so the database's primary key does
the work: there is no second table to keep in step, and two requests at the
same moment can't both win.
"""
import uuid
from collections.abc import Callable
from typing import TypeVar

from fastapi import Depends, Header
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.models.user import User

Row = TypeVar("Row")
NAMESPACE = uuid.UUID("5f0d9a0e-6a0b-4c57-9d5e-0f6d7c1f2b11")


def row_id(
    key: str | None = Header(default=None, alias="Idempotency-Key", min_length=8, max_length=100),
    user: User = Depends(get_current_user),
) -> uuid.UUID | None:
    # The user is part of it: nobody can reach another account's row with a key.
    return uuid.uuid5(NAMESPACE, f"{user.id}:{key}") if key else None


def create_once(db: Session, model: type[Row], new_id: uuid.UUID | None, create: Callable[[], Row]) -> Row:
    if new_id is None:
        return create()
    existing = db.get(model, new_id)
    if existing is not None:
        return existing
    try:
        return create()
    except IntegrityError:
        db.rollback()
        existing = db.get(model, new_id)
        if existing is None:
            raise  # some other constraint failed
        return existing
