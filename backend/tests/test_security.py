"""Cross-cutting checks: CORS, rate limits, ownership, error bodies, AI failure."""
import io
import json
import logging
import uuid

import httpx
import pytest

from app.ai import ram_core
from app.ai.provider import AIProviderUnavailable, parse_json_envelope_response
from app.ai.providers_groq import GroqProvider
from app.core import rate_limit
from app.core.logging import JsonFormatter, RedactingFilter
from app.core.rate_limit import limiter
from app.main import app
from tests.helpers import register_and_login

ID = str(uuid.uuid4())


def test_every_route_needs_sign_in_unless_listed_here(client):
    public = {
        "/health", "/health/ready",
        "/api/v1/auth/register", "/api/v1/auth/login", "/api/v1/auth/refresh",
        "/api/v1/auth/verify-email/request", "/api/v1/auth/verify-email/confirm",
        "/api/v1/auth/forgot-password", "/api/v1/auth/reset-password",
        "/api/v1/auth/account-deletion/request", "/api/v1/auth/account-deletion/confirm",
    }
    checked = 0
    for path, methods in app.openapi()["paths"].items():
        if path in public:
            continue
        url = path
        for name in ("goal_id", "task_id", "habit_id", "conversation_id", "message_id", "memory_id", "log_id",
                     "income_id", "expense_id", "budget_id", "event_id", "countdown_id", "notification_id",
                     "call_id", "prediction_id", "command_id"):
            url = url.replace("{" + name + "}", ID)
        assert "{" not in url, path
        for method in methods:
            assert client.request(method.upper(), url, json={}).status_code == 401, (method, path)
            checked += 1
    assert checked > 60


def test_other_users_ids_are_not_found(client):
    owner, intruder = register_and_login(client), register_and_login(client, email="b@example.com")
    post = lambda path, body: client.post(f"/api/v1{path}", json=body, headers=owner).json()["id"]  # noqa: E731
    urls = [
        f"/goals/{post('/goals', {'title': 'x'})}",
        f"/tasks/{post('/tasks', {'title': 'x'})}",
        f"/habits/{post('/habits', {'title': 'x'})}",
        f"/memories/{post('/memories', {'content': 'x'})}",
        f"/conversations/{post('/conversations', {})}",
        f"/health/water/{post('/health/water', {'amount_ml': 100})}",
        f"/finance/income/{post('/finance/income', {'source': 'x', 'amount': 1, 'received_at': '2026-01-01'})}",
        f"/smoking/events/{post('/smoking/events', {'trigger': 'x', 'craving_intensity': 1, 'outcome': 'resisted'})}",
        f"/countdowns/{post('/countdowns', {'title': 'x', 'target_datetime': '2030-01-01T00:00:00Z'})}",
    ]
    for url in urls:
        assert client.delete(f"/api/v1{url}", headers=intruder).status_code == 404, url
        assert client.delete(f"/api/v1{url}", headers=owner).status_code == 204, url


def test_task_cannot_point_at_someone_elses_goal(client):
    owner, intruder = register_and_login(client), register_and_login(client, email="b@example.com")
    goal = client.post("/api/v1/goals", json={"title": "Mine"}, headers=owner).json()["id"]
    assert client.post("/api/v1/tasks", json={"title": "t", "goal_id": goal}, headers=intruder).status_code == 404
    task = client.post("/api/v1/tasks", json={"title": "t"}, headers=intruder).json()["id"]
    assert client.patch(f"/api/v1/tasks/{task}", json={"goal_id": goal}, headers=intruder).status_code == 404


def test_cors_allows_nothing_that_is_not_configured(client):
    response = client.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in response.headers


def test_login_attempts_are_rate_limited(client):
    limiter.enabled = True
    codes = [
        client.post("/api/v1/auth/login", json={"email": "a@example.com", "password": "x"}).status_code
        for _ in range(12)
    ]
    assert codes[0] == 401 and codes[-1] == 429


def test_client_ip_ignores_forwarded_headers_unless_configured(monkeypatch):
    class Request:
        headers = {"cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1"}
        client = type("C", (), {"host": "10.0.0.1"})

    assert rate_limit.client_ip(Request) == "10.0.0.1"
    monkeypatch.setattr(rate_limit.settings, "CLIENT_IP_HEADER", "cf-connecting-ip")
    assert rate_limit.client_ip(Request) == "203.0.113.9"


def test_null_in_a_required_field_is_a_client_error_not_a_crash(client):
    headers = register_and_login(client)
    task = client.post("/api/v1/tasks", json={"title": "t"}, headers=headers).json()["id"]
    assert client.patch(f"/api/v1/tasks/{task}", json={"title": None}, headers=headers).status_code in (409, 422)


def test_sensitive_fields_never_reach_the_log_stream():
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonFormatter())
    handler.addFilter(RedactingFilter())
    log = logging.Logger("t")
    log.addHandler(handler)
    log.info("x", extra={"password": "p4ss", "refresh_token": "r3fresh", "widget_token": "w1dget", "path": "/ok"})
    assert "p4ss" not in stream.getvalue() and "r3fresh" not in stream.getvalue()
    assert "w1dget" not in stream.getvalue() and "/ok" in stream.getvalue()


def test_health_answers_head_requests(client):
    assert client.head("/health").status_code == 200


# ---- AI failure paths, with the network mocked ----


def _groq(monkeypatch, response=None, error=None):
    def post(*args, **kwargs):
        if error:
            raise error
        return response

    monkeypatch.setattr(httpx, "post", post)
    return GroqProvider(api_key="test", model_name="m")


def _reply(content):
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def test_groq_success(monkeypatch):
    content = json.dumps({"reply": "Hi", "memory_updates": [{"category": "fact", "content": "Likes tea"}]})
    result = _groq(monkeypatch, _reply(content)).generate(system_prompt="s", history=[], max_tokens=10)
    assert result.reply_text == "Hi" and result.memory_updates[0]["confidence"] == 0.6


@pytest.mark.parametrize(
    "response,error",
    [
        (None, httpx.ConnectError("down")),
        (httpx.Response(429, text="limited"), None),
        (httpx.Response(200, text="not json"), None),
        (httpx.Response(200, json={"choices": []}), None),
    ],
)
def test_groq_failures_become_unavailable(monkeypatch, response, error):
    with pytest.raises(AIProviderUnavailable):
        _groq(monkeypatch, response, error).generate(system_prompt="s", history=[], max_tokens=10)


@pytest.mark.parametrize("updates", ["nope", [1], [{"category": 1, "content": "x"}], [{"category": "fact"}], None])
def test_malformed_memory_candidates_do_not_lose_the_reply(updates):
    result = parse_json_envelope_response(json.dumps({"reply": "Hi", "memory_updates": updates}))
    assert result.reply_text == "Hi" and result.memory_updates == []


def test_outage_saves_the_message_and_labels_the_reply(client, monkeypatch):
    class Down:
        def generate(self, **_):
            raise AIProviderUnavailable("down")

    monkeypatch.setattr(ram_core, "get_provider", Down)
    headers = register_and_login(client)
    conversation = client.post("/api/v1/conversations", json={}, headers=headers).json()["id"]
    url = f"/api/v1/conversations/{conversation}/messages"
    body = client.post(url, json={"content": "hello"}, headers=headers).json()
    assert body["assistant_message"]["is_fallback"] is True
    assert client.get(url, headers=headers).json()[0]["content"] == "hello"


def test_reporting_a_reply(client):
    headers, other = register_and_login(client), register_and_login(client, email="b@example.com")
    conversation = client.post("/api/v1/conversations", json={}, headers=headers).json()["id"]
    exchange = client.post(
        f"/api/v1/conversations/{conversation}/messages", json={"content": "hello"}, headers=headers
    ).json()
    url = f"/api/v1/conversations/messages/{exchange['assistant_message']['id']}/report"
    assert client.post(url, json={"reason": "harmful"}, headers=headers).status_code == 201
    assert client.post(url, json={"reason": "inaccurate"}, headers=headers).json()["reason"] == "inaccurate"
    assert client.post(url, json={"reason": "harmful"}, headers=other).status_code == 404
    assert client.post(url, json={"reason": "dislike"}, headers=headers).status_code == 422
    mine = f"/api/v1/conversations/messages/{exchange['user_message']['id']}/report"
    assert client.post(mine, json={"reason": "harmful"}, headers=headers).status_code == 404


def test_user_added_memory_is_stored_as_known(client):
    headers = register_and_login(client)
    body = client.post("/api/v1/memories", json={"content": "I train at 6am"}, headers=headers).json()
    assert (body["source"], body["confidence"]) == ("user_stated", 1.0)
    assert client.post("/api/v1/memories", json={"content": "   "}, headers=headers).status_code == 422
