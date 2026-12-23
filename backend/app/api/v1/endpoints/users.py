from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.v1.deps import get_current_user
from app.core.config import get_settings
from app.core.rate_limit import client_ip, limiter
from app.core.security import verify_password
from app.database.session import get_db
from app.models.user import User
from app.schemas.auth import DeleteAccountRequest
from app.schemas.user import ProfileUpdate, UserRead
from app.services import audit_service, auth_service, notification_service, profile_service

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserRead)
def read_current_user(current_user: User = Depends(get_current_user)) -> UserRead:
    return current_user


@router.patch("/me/profile", response_model=UserRead)
def update_current_profile(
    payload: ProfileUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserRead:
    # current_user comes from the verified JWT, never from the body, so only
    # the owner's profile can be touched.
    old_timezone = current_user.profile.timezone
    profile_service.update_profile(db, current_user, payload)
    db.refresh(current_user)
    if current_user.profile.timezone != old_timezone:
        # Quiet hours are local hours, so reminder times shift with the zone.
        notification_service.resync_countdown_reminders(db, current_user.id)
    return current_user


@router.post("/me/delete", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit(get_settings().RATE_LIMIT_AUTH)
def delete_current_user(
    payload: DeleteAccountRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    if not verify_password(payload.password, current_user.hashed_password):
        audit_service.record_event(
            db, "delete_account", user_id=current_user.id, status="failure", ip_address=client_ip(request)
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Password is incorrect.")
    auth_service.delete_account(db, current_user)
    audit_service.record_event(db, "delete_account", metadata={"path": "in_app"})
