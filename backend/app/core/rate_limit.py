"""
Request rate limiting.

Behind a hosting proxy `request.client.host` is the proxy, so without
CLIENT_IP_HEADER every user would share one bucket. The header is opt-in
because trusting it when no proxy overwrites it lets callers forge their
address. X-Forwarded-For is deliberately not parsed: Render appends to
whatever the caller sent, so its first value is attacker-controlled.

Counters live in process memory: with N workers the effective limit is N
times the configured one.
"""
from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address

from app.core.config import get_settings

settings = get_settings()


def client_ip(request: Request) -> str:
    header = settings.CLIENT_IP_HEADER.strip()
    if header:
        value = request.headers.get(header, "").strip()
        if value:
            return value[:64]
    return get_remote_address(request)


limiter = Limiter(key_func=client_ip, default_limits=[settings.RATE_LIMIT_DEFAULT])
