"""Keeps the Kotlin widgets and this API in step.

The Android unit tests parse widget_summary.json. This test builds the same
account, asks the real endpoint, and fails if its shape no longer matches.
After an intended change: UPDATE_FIXTURES=1 pytest tests/test_widget_contract.py
"""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import pytest

from tests.helpers import register_and_login

FIXTURE = (
    Path(__file__).resolve().parents[2]
    / "frontend/android/app/src/test/resources/widget_summary.json"
)


def _shape(value):
    """Keys and JSON types. Numbers and text may differ; structure may not."""
    if isinstance(value, dict):
        return {key: _shape(item) for key, item in sorted(value.items())}
    if isinstance(value, list):
        return [_shape(value[0])] if value else []
    return type(value).__name__


@pytest.mark.skipif(not FIXTURE.parent.exists(), reason="Android project not checked out")
def test_summary_matches_the_fixture_the_android_tests_parse(client):
    app = register_and_login(client)
    today = datetime.now(timezone.utc).date().isoformat()
    post = lambda path, body: client.post(f"/api/v1{path}", json=body, headers=app).json()  # noqa: E731
    post("/tasks", {"title": "Ship it", "due_date": today, "is_daily_mission": True})
    post("/countdowns", {"title": "Exam", "target_datetime": "2030-01-01T10:00:00Z"})
    post("/habits", {"title": "Read"})
    post(f"/habits/{post('/habits', {'title': 'Walk'})['id']}/logs", {})
    post("/health/water", {"amount_ml": 500})
    client.patch("/api/v1/widgets/preferences", json={"water_goal_ml": 1000}, headers=app)
    token = post("/widgets/session", {})["token"]
    body = client.get("/api/v1/widgets/summary", headers={"Authorization": f"Bearer {token}"}).json()

    if os.environ.get("UPDATE_FIXTURES"):
        FIXTURE.write_text(json.dumps(body, indent=2, ensure_ascii=False) + "\n")
    assert _shape(body) == _shape(json.loads(FIXTURE.read_text()))
