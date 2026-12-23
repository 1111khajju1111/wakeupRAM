from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.v1.deps import AuthContext, get_auth_context
from app.core.config import get_settings
from app.core.rate_limit import client_ip, limiter
from app.core.security import TokenPayloadError
from app.database.session import get_db
from app.schemas.auth import (
    ChangePasswordRequest,
    EmailRequest,
    LoginRequest,
    RefreshRequest,
    ResetPasswordRequest,
    StatusMessage,
    TokenPair,
    TokenRequest,
)
from app.schemas.user import UserCreate, UserRead
from app.services import audit_service, auth_service, email_service, session_service

router = APIRouter(prefix="/auth", tags=["auth"])
settings = get_settings()

# The same words whether or not the address has an account.
LINK_SENT = "If that address has an account, a link is on its way."


def _require_email() -> None:
    """Says so plainly (for every address alike) instead of pretending a
    message was sent."""
    if not email_service.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Email delivery isn't set up on this server."
        )


def _email_link(
    db: Session, background: BackgroundTasks, request: Request, email: str, purpose: str
) -> StatusMessage:
    _require_email()
    user = auth_service.find_by_email(db, email)
    if user is not None and user.is_active and not (purpose == "verify_email" and user.is_verified):
        background.add_task(
            email_service.send_in_background, *auth_service.create_link_email(db, user, purpose)
        )
        audit_service.record_event(db, f"{purpose}_requested", user_id=user.id, ip_address=client_ip(request))
    return StatusMessage(detail=LINK_SENT)


def _invalid_link(exc: Exception) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/register", response_model=UserRead, status_code=status.HTTP_201_CREATED)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def register(
    payload: UserCreate, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)
) -> UserRead:
    ip = client_ip(request)
    try:
        user = auth_service.register_user(db, payload.email, payload.password)
    except auth_service.AuthError as exc:
        audit_service.record_event(db, "register", status="failure", ip_address=ip)
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    audit_service.record_event(db, "register", user_id=user.id, ip_address=ip)
    if email_service.is_configured():
        background.add_task(
            email_service.send_in_background, *auth_service.create_link_email(db, user, "verify_email")
        )
    db.refresh(user)
    return user


@router.post("/login", response_model=TokenPair)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)) -> TokenPair:
    ip = client_ip(request)
    try:
        user = auth_service.authenticate_user(db, payload.email, payload.password)
    except auth_service.AuthError as exc:
        # Never record which part failed: that helps an attacker enumerate accounts.
        audit_service.record_event(db, "login", status="failure", ip_address=ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc

    if settings.REQUIRE_EMAIL_VERIFICATION and not user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Confirm your email address before signing in."
        )

    access_token, refresh_token = session_service.open_session(db, user)
    audit_service.record_event(db, "login", user_id=user.id, ip_address=ip)
    return TokenPair(access_token=access_token, refresh_token=refresh_token)


@router.post("/refresh", response_model=TokenPair)
def refresh(payload: RefreshRequest, request: Request, db: Session = Depends(get_db)) -> TokenPair:
    ip = client_ip(request)
    try:
        user_id, access_token, refresh_token = session_service.rotate(db, payload.refresh_token)
    except (TokenPayloadError, session_service.SessionError) as exc:
        audit_service.record_event(db, "token_refresh", status="failure", ip_address=ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired refresh token"
        ) from exc
    audit_service.record_event(db, "token_refresh", user_id=user_id, ip_address=ip)
    return TokenPair(access_token=access_token, refresh_token=refresh_token)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request, context: AuthContext = Depends(get_auth_context), db: Session = Depends(get_db)
) -> None:
    user_id = context.user.id
    session_service.revoke(db, context.session.id)
    audit_service.record_event(db, "logout", user_id=user_id, ip_address=client_ip(request))


@router.post("/logout-all", status_code=status.HTTP_204_NO_CONTENT)
def logout_all(
    request: Request, context: AuthContext = Depends(get_auth_context), db: Session = Depends(get_db)
) -> None:
    user_id = context.user.id
    session_service.revoke_all(db, user_id)
    audit_service.record_event(db, "logout_all", user_id=user_id, ip_address=client_ip(request))


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> None:
    ip, user_id = client_ip(request), context.user.id
    try:
        auth_service.change_password(
            db, context.user, payload.current_password, payload.new_password, context.session.id
        )
    except auth_service.AuthError as exc:
        audit_service.record_event(db, "change_password", user_id=user_id, status="failure", ip_address=ip)
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    audit_service.record_event(db, "change_password", user_id=user_id, ip_address=ip)


@router.post("/verify-email/request", response_model=StatusMessage, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit(settings.RATE_LIMIT_EMAIL)
def request_verification(
    payload: EmailRequest, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)
) -> StatusMessage:
    return _email_link(db, background, request, payload.email, "verify_email")


@router.post("/verify-email/confirm", response_model=StatusMessage)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def confirm_verification(payload: TokenRequest, request: Request, db: Session = Depends(get_db)) -> StatusMessage:
    try:
        user = auth_service.verify_email(db, payload.token)
    except auth_service.InvalidTokenError as exc:
        raise _invalid_link(exc) from exc
    audit_service.record_event(db, "verify_email", user_id=user.id, ip_address=client_ip(request))
    return StatusMessage(detail="Email confirmed.")


@router.post("/forgot-password", response_model=StatusMessage, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit(settings.RATE_LIMIT_EMAIL)
def forgot_password(
    payload: EmailRequest, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)
) -> StatusMessage:
    return _email_link(db, background, request, payload.email, "reset_password")


@router.post("/reset-password", response_model=StatusMessage)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def reset_password(payload: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)) -> StatusMessage:
    try:
        user = auth_service.reset_password(db, payload.token, payload.new_password)
    except auth_service.InvalidTokenError as exc:
        raise _invalid_link(exc) from exc
    audit_service.record_event(db, "reset_password", user_id=user.id, ip_address=client_ip(request))
    return StatusMessage(detail="Password changed. Sign in with the new one.")


# Public account-deletion path (no sign-in): email a link, then confirm it.


@router.post("/account-deletion/request", response_model=StatusMessage, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit(settings.RATE_LIMIT_EMAIL)
def request_account_deletion(
    payload: EmailRequest, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)
) -> StatusMessage:
    return _email_link(db, background, request, payload.email, "delete_account")


@router.post("/account-deletion/confirm", response_model=StatusMessage)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def confirm_account_deletion(
    payload: TokenRequest, request: Request, db: Session = Depends(get_db)
) -> StatusMessage:
    try:
        user = auth_service.consume_token(db, payload.token, "delete_account")
    except auth_service.InvalidTokenError as exc:
        raise _invalid_link(exc) from exc
    auth_service.delete_account(db, user)
    audit_service.record_event(db, "delete_account", metadata={"path": "web"})
    return StatusMessage(detail="Your account and data have been deleted.")
