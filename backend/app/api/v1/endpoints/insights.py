from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.timeutils import local_today
from app.database.session import get_db
from app.models.user import User
from app.services import habit_service, insight_service

router = APIRouter(prefix="/insights", tags=["insights"])


class InsightRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    key: str
    basis: str
    observation: str
    suggestion: str
    confidence_percent: int | None


class InsightFeedback(BaseModel):
    key: str = Field(max_length=80)
    helpful: bool


@router.get("/today", response_model=InsightRead | None)
def today_insight(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> InsightRead | None:
    """Inside the app patterns are included: unlike a widget, only the signed-in user sees it."""
    return insight_service.insight_for_today(
        db,
        user.id,
        habit_service.list_habits(db, user.id, active_only=True),
        local_today(db, user.id),
        user.profile.preferred_language if user.profile else "en",
        include_patterns=True,
    )


@router.post("/feedback", status_code=status.HTTP_204_NO_CONTENT)
def insight_feedback(
    payload: InsightFeedback, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> None:
    try:
        insight_service.give_feedback(db, user.id, payload.key, payload.helpful)
    except insight_service.NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
