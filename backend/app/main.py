import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from sqlalchemy import text
from sqlalchemy.exc import DataError, IntegrityError, SQLAlchemyError

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.logging import configure_logging, get_logger, request_id_var
from app.core.rate_limit import limiter
from app.database.session import SessionLocal, engine
from app.notifications import scheduler as notification_scheduler

settings = get_settings()
configure_logging()
logger = get_logger("wakeupram.request")


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.is_production and not settings.cors_origins_list:
        logger.warning("cors_allowed_origins_empty: browsers and the Android app will be blocked")
    scheduler = notification_scheduler.start(engine, SessionLocal) if settings.SCHEDULER_ENABLED else None
    try:
        yield
    finally:
        if scheduler is not None:
            scheduler.shutdown(wait=False)


app = FastAPI(
    title="Wake Up Ram API",
    version="1.2.0",
    description="Personal AI companion, discipline system and life-intelligence platform.",
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
# The middleware is what applies `default_limits` to every route.
app.add_middleware(SlowAPIMiddleware)

# Only origins configured per environment; empty means no cross-origin access.
# The Capacitor Android app's origin is https://localhost. Credentials stay
# off: auth is a bearer header, never a cookie.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID", "Idempotency-Key"],
    expose_headers=["X-Request-ID"],
)


@app.middleware("http")
async def request_context_middleware(request: Request, call_next):
    # A caller-supplied id is echoed into logs, so accept only safe ones.
    supplied = request.headers.get("x-request-id", "")
    request_id = supplied if 0 < len(supplied) <= 64 and supplied.replace("-", "").isalnum() else str(uuid.uuid4())
    token = request_id_var.set(request_id)
    start = time.perf_counter()
    try:
        response = await call_next(request)
        logger.info(
            "request_handled",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": round((time.perf_counter() - start) * 1000, 2),
            },
        )
        response.headers["x-request-id"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response
    finally:
        request_id_var.reset(token)


app.include_router(api_router)


# HEAD as well as GET: uptime monitors commonly send HEAD.
@app.api_route("/health", methods=["GET", "HEAD"], tags=["system"])
@limiter.exempt
def health_check() -> JSONResponse:
    """Liveness only, so a database blip doesn't make the host kill the app."""
    return JSONResponse({"status": "ok", "environment": settings.ENVIRONMENT})


@app.api_route("/health/ready", methods=["GET", "HEAD"], tags=["system"])
@limiter.exempt
def readiness_check() -> JSONResponse:
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse({"status": "unavailable", "database": "unreachable"}, status_code=503)
    return JSONResponse({"status": "ok", "database": "ok"})


@app.exception_handler(IntegrityError)
@app.exception_handler(DataError)
def database_rejection_handler(request: Request, exc: Exception) -> JSONResponse:
    # A value the schema let through but the database refused (null in a
    # required column, number out of range). The client's problem, not a 500.
    logger.warning("database_rejected_request", extra={"path": request.url.path, "kind": type(exc).__name__})
    return JSONResponse(status_code=409, content={"detail": "That change conflicts with stored data."})


@app.exception_handler(Exception)
def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # Full traceback to server logs, never to the client.
    logger.error("unhandled_exception", exc_info=exc, extra={"method": request.method, "path": request.url.path})
    return JSONResponse(
        status_code=500,
        content={"detail": "An unexpected error occurred. Please try again."},
    )
