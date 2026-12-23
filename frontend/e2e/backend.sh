#!/usr/bin/env bash
# The real backend for end-to-end tests. Emails land in e2e/.mail.log.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../../backend"
export ENVIRONMENT=test JWT_SECRET_KEY=e2e-only-secret-key-that-is-long-enough AI_PROVIDER=deterministic
export EMAIL_PROVIDER=console GOOGLE_API_KEY= SCHEDULER_ENABLED=true SCHEDULER_INTERVAL_MINUTES=1
export RATE_LIMIT_DEFAULT=5000/minute RATE_LIMIT_AUTH=1000/minute RATE_LIMIT_EMAIL=1000/hour PYTHONUNBUFFERED=1
PYTHON="${PYTHON:-python}"
"$PYTHON" -m alembic upgrade head
exec "$PYTHON" -m uvicorn app.main:app --port 8123 > "$here/.mail.log" 2>&1
