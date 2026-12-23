from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core.security import hash_password, verify_password
from app.models.auth_session import AuthSession, OneTimeToken
from app.models.user import User
from app.services import auth_service, email_service, session_service
from tests.helpers import register_and_login

EMAIL, PASSWORD = "ram@example.com", "strongpassword123"


def _login(client, password=PASSWORD):
    return client.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})


def _auth(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


def _refresh(client, token):
    return client.post("/api/v1/auth/refresh", json={"refresh_token": token})


@pytest.fixture()
def outbox(monkeypatch):
    sent = []
    monkeypatch.setattr(email_service, "is_configured", lambda: True)
    monkeypatch.setattr(email_service, "send", lambda to, subject, text: sent.append((to, subject, text)))
    return sent


def _token_from(mail):
    return mail[2].split("#token=")[1].split()[0]


@pytest.fixture()
def tokens(client):
    register_and_login(client)
    return _login(client).json()


def test_refresh_rotates_and_old_token_is_replaced(client, tokens):
    second = _refresh(client, tokens["refresh_token"]).json()
    assert second["refresh_token"] != tokens["refresh_token"]
    assert _refresh(client, second["refresh_token"]).status_code == 200


def test_immediate_retry_of_a_lost_refresh_response_is_tolerated(client, tokens):
    first = _refresh(client, tokens["refresh_token"]).json()
    retry = _refresh(client, tokens["refresh_token"])
    assert retry.status_code == 200
    assert retry.json()["refresh_token"] == first["refresh_token"]


def test_reusing_a_replaced_token_later_revokes_the_session(client, tokens, db_session):
    current = _refresh(client, tokens["refresh_token"]).json()
    session = db_session.execute(
        select(AuthSession).where(AuthSession.rotated_at.isnot(None))
    ).scalar_one()
    session.rotated_at = session.rotated_at - timedelta(minutes=5)
    db_session.commit()

    assert _refresh(client, tokens["refresh_token"]).status_code == 401
    # The thief and the owner are both out.
    assert _refresh(client, current["refresh_token"]).status_code == 401
    assert client.get("/api/v1/users/me", headers=_auth(current)).status_code == 401


def test_logout_kills_access_and_refresh_tokens_immediately(client, tokens):
    assert client.post("/api/v1/auth/logout", headers=_auth(tokens)).status_code == 204
    assert client.get("/api/v1/users/me", headers=_auth(tokens)).status_code == 401
    assert _refresh(client, tokens["refresh_token"]).status_code == 401


def test_logout_leaves_other_devices_signed_in(client, tokens):
    other = _login(client).json()
    client.post("/api/v1/auth/logout", headers=_auth(tokens))
    assert client.get("/api/v1/users/me", headers=_auth(other)).status_code == 200


def test_logout_all(client, tokens):
    other = _login(client).json()
    client.post("/api/v1/auth/logout-all", headers=_auth(tokens))
    assert client.get("/api/v1/users/me", headers=_auth(other)).status_code == 401


def test_change_password_signs_out_other_devices_only(client, tokens):
    other = _login(client).json()
    body = {"current_password": PASSWORD, "new_password": "anotherpassword1"}
    assert client.post("/api/v1/auth/change-password", json=body, headers=_auth(tokens)).status_code == 204
    assert client.get("/api/v1/users/me", headers=_auth(tokens)).status_code == 200
    assert client.get("/api/v1/users/me", headers=_auth(other)).status_code == 401
    assert _login(client).status_code == 401
    assert _login(client, "anotherpassword1").status_code == 200


def test_change_password_needs_the_current_one(client, tokens):
    body = {"current_password": "wrong-password", "new_password": "anotherpassword1"}
    assert client.post("/api/v1/auth/change-password", json=body, headers=_auth(tokens)).status_code == 403
    assert _login(client).status_code == 200


def test_verification_email_flow(client, outbox):
    headers = register_and_login(client)
    assert client.get("/api/v1/users/me", headers=headers).json()["is_verified"] is False
    token = _token_from(outbox[0])
    assert outbox[0][0] == EMAIL
    assert client.post("/api/v1/auth/verify-email/confirm", json={"token": token}).status_code == 200
    assert client.get("/api/v1/users/me", headers=headers).json()["is_verified"] is True
    assert client.post("/api/v1/auth/verify-email/confirm", json={"token": token}).status_code == 400


def test_login_can_require_verification(client, outbox, monkeypatch):
    monkeypatch.setattr("app.api.v1.endpoints.auth.settings.REQUIRE_EMAIL_VERIFICATION", True)
    client.post("/api/v1/auth/register", json={"email": EMAIL, "password": PASSWORD})
    assert _login(client).status_code == 403
    client.post("/api/v1/auth/verify-email/confirm", json={"token": _token_from(outbox[0])})
    assert _login(client).status_code == 200


def test_password_reset_flow_revokes_sessions_and_is_single_use(client, tokens, outbox):
    assert client.post("/api/v1/auth/forgot-password", json={"email": EMAIL}).status_code == 202
    token = _token_from(outbox[-1])
    body = {"token": token, "new_password": "brandnewpassword"}
    assert client.post("/api/v1/auth/reset-password", json=body).status_code == 200
    assert client.get("/api/v1/users/me", headers=_auth(tokens)).status_code == 401
    assert _login(client, "brandnewpassword").status_code == 200
    assert client.post("/api/v1/auth/reset-password", json=body).status_code == 400


def test_a_newer_reset_link_voids_the_older_one(client, tokens, outbox):
    client.post("/api/v1/auth/forgot-password", json={"email": EMAIL})
    client.post("/api/v1/auth/forgot-password", json={"email": EMAIL})
    old, new = _token_from(outbox[-2]), _token_from(outbox[-1])
    post = lambda t: client.post("/api/v1/auth/reset-password", json={"token": t, "new_password": "brandnewpassword"})  # noqa: E731
    assert post(old).status_code == 400
    assert post(new).status_code == 200


def test_expired_reset_link_is_rejected(client, tokens, outbox, db_session):
    client.post("/api/v1/auth/forgot-password", json={"email": EMAIL})
    row = db_session.execute(
        select(OneTimeToken).where(OneTimeToken.purpose == "reset_password")
    ).scalar_one()
    row.expires_at -= timedelta(days=1)
    db_session.commit()
    body = {"token": _token_from(outbox[-1]), "new_password": "brandnewpassword"}
    assert client.post("/api/v1/auth/reset-password", json=body).status_code == 400


def test_a_link_only_works_for_its_own_purpose(client, tokens, outbox):
    client.post("/api/v1/auth/forgot-password", json={"email": EMAIL})
    token = _token_from(outbox[-1])
    assert client.post("/api/v1/auth/account-deletion/confirm", json={"token": token}).status_code == 400


def test_forgot_password_answers_the_same_for_unknown_addresses(client, tokens, outbox):
    sent_before = len(outbox)
    known = client.post("/api/v1/auth/forgot-password", json={"email": EMAIL})
    unknown = client.post("/api/v1/auth/forgot-password", json={"email": "nobody@example.com"})
    assert (known.status_code, known.json()) == (unknown.status_code, unknown.json())
    assert len(outbox) == sent_before + 1


def test_without_email_configured_the_api_says_so(client, tokens):
    response = client.post("/api/v1/auth/forgot-password", json={"email": EMAIL})
    assert response.status_code == 503


def test_only_hashes_of_emailed_tokens_are_stored(client, tokens, outbox, db_session):
    client.post("/api/v1/auth/forgot-password", json={"email": EMAIL})
    stored = db_session.execute(select(OneTimeToken.token_hash)).scalars().all()
    assert _token_from(outbox[-1]) not in stored


def test_email_is_case_insensitive(client, tokens):
    response = client.post("/api/v1/auth/login", json={"email": "RAM@Example.com", "password": PASSWORD})
    assert response.status_code == 200
    duplicate = client.post("/api/v1/auth/register", json={"email": "Ram@example.com", "password": PASSWORD})
    assert duplicate.status_code == 409


def test_hashes_from_the_passlib_era_still_verify():
    legacy = "$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW"  # passlib docs: "secret"
    assert verify_password("secret", legacy)
    assert not verify_password("Secret", legacy)
    assert verify_password("x" * 100, hash_password("x" * 100))


def test_expired_session_is_rejected(client, tokens, db_session):
    for session in db_session.execute(select(AuthSession)).scalars():
        session.expires_at -= timedelta(days=365)
    db_session.commit()
    assert client.get("/api/v1/users/me", headers=_auth(tokens)).status_code == 401


def test_tokens_issued_before_sessions_existed_are_rejected(client, tokens, db_session):
    import jwt

    user = db_session.execute(select(User)).scalar_one()
    legacy = jwt.encode({"sub": str(user.id), "type": "access", "exp": 4102444800},
                        session_service.settings.JWT_SECRET_KEY, algorithm="HS256")
    assert client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {legacy}"}).status_code == 401


def test_deactivated_user_cannot_refresh(client, tokens, db_session):
    auth_service.find_by_email(db_session, EMAIL).is_active = False
    db_session.commit()
    assert _refresh(client, tokens["refresh_token"]).status_code == 401
