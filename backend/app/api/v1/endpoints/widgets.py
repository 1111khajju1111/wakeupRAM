"""
Two audiences: the app (normal access token) manages the widget session and
preferences; the widgets themselves use a credential that opens only
/summary and the two quick actions.
"""
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.v1.deps import AuthContext, get_auth_context, get_current_user, get_widget_user
from app.core.timeutils import local_today
from app.database.session import get_db
from app.models.user import User
from app.schemas.habit import HabitLogCreate
from app.schemas.health import WaterLogCreate
from app.schemas.widget import (
    WidgetHabitComplete,
    WidgetPreferenceRead,
    WidgetPreferenceUpdate,
    WidgetSession,
    WidgetSummary,
    WidgetWaterCreate,
)
from app.services import habit_service, health_service, session_service, widget_service

router = APIRouter(prefix="/widgets", tags=["widgets"])


@router.post("/session", response_model=WidgetSession, status_code=status.HTTP_201_CREATED)
def create_widget_session(
    context: AuthContext = Depends(get_auth_context), db: Session = Depends(get_db)
) -> WidgetSession:
    """Issues this device's widget credential, replacing any earlier one."""
    user_id = context.user.id
    return WidgetSession(token=session_service.issue_widget_token(db, context.session), user_id=user_id)


@router.get("/preferences", response_model=WidgetPreferenceRead)
def get_widget_preferences(
    current_user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> WidgetPreferenceRead:
    return widget_service.get_preferences(db, current_user.id)


@router.patch("/preferences", response_model=WidgetPreferenceRead)
def update_widget_preferences(
    payload: WidgetPreferenceUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WidgetPreferenceRead:
    return widget_service.update_preferences(db, current_user.id, payload)


@router.get("/summary", response_model=WidgetSummary)
def get_widget_summary(user: User = Depends(get_widget_user), db: Session = Depends(get_db)) -> WidgetSummary:
    return widget_service.build_summary(db, user)


@router.post("/habits/{habit_id}/complete", response_model=WidgetSummary)
def complete_habit(
    habit_id: uuid.UUID,
    payload: WidgetHabitComplete,
    user: User = Depends(get_widget_user),
    db: Session = Depends(get_db),
) -> WidgetSummary:
    """Idempotent: one completion per habit per day."""
    today = local_today(db, user.id)
    if not today - timedelta(days=1) <= payload.completed_on <= today:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That day can't be logged from a widget.")
    try:
        habit_service.log_habit_completion(
            db, user.id, habit_id, HabitLogCreate(completed_on=payload.completed_on), keep_existing=True
        )
    except habit_service.NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    db.expire_all()
    return widget_service.build_summary(db, user)


@router.post("/water", response_model=WidgetSummary)
def add_water(
    payload: WidgetWaterCreate, user: User = Depends(get_widget_user), db: Session = Depends(get_db)
) -> WidgetSummary:
    """Idempotent on `request_id`."""
    health_service.create_water_log(
        db, user.id, WaterLogCreate(amount_ml=payload.amount_ml), client_request_id=payload.request_id
    )
    return widget_service.build_summary(db, user)
