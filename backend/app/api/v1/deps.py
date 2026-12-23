import uuid
from dataclasses import dataclass

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer, OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.core.security import TokenPayloadError, decode_token
from app.database.session import get_db
from app.models.auth_session import AuthSession
from app.models.user import User
from app.services import session_service

# tokenUrl is documentation-only for the OpenAPI schema.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")
widget_scheme = HTTPBearer(auto_error=False, scheme_name="WidgetToken")


@dataclass
class AuthContext:
    user: User
    session: AuthSession


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_auth_context(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)) -> AuthContext:
    try:
        payload = decode_token(token, expected_type="access")
    except TokenPayloadError as exc:
        raise _unauthorized() from exc

    # Looked up on every request so sign-out, password change and account
    # deletion take effect immediately rather than when the token expires.
    session = db.get(AuthSession, uuid.UUID(payload["sid"]))
    if session is None or str(session.user_id) != payload["sub"] or not session_service.is_live(session):
        raise _unauthorized()
    user = db.get(User, session.user_id)
    if user is None or not user.is_active:
        raise _unauthorized()
    return AuthContext(user=user, session=session)


def get_current_user(context: AuthContext = Depends(get_auth_context)) -> User:
    return context.user


def get_widget_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(widget_scheme), db: Session = Depends(get_db)
) -> User:
    user = session_service.user_for_widget_token(db, credentials.credentials) if credentials else None
    if user is None:
        raise _unauthorized()
    return user
