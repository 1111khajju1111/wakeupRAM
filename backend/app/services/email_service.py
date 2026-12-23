"""
Transactional email behind one function.

Providers: `resend` (HTTPS API; works on hosts that block SMTP ports),
`smtp`, `console` (development only: prints the message), `none`.
With `none`, callers must tell the user email isn't available. Nothing here
ever reports a message as sent when it wasn't.
"""
import smtplib
from email.message import EmailMessage

import httpx

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)
settings = get_settings()
RESEND_API_URL = "https://api.resend.com/emails"


class EmailUnavailable(RuntimeError):
    pass


def is_configured() -> bool:
    provider = settings.EMAIL_PROVIDER.lower()
    if not settings.FRONTEND_BASE_URL:
        return False  # links would have nowhere to point
    if provider == "console":
        return not settings.is_production
    if provider == "resend":
        return bool(settings.RESEND_API_KEY and settings.EMAIL_FROM)
    if provider == "smtp":
        return bool(settings.SMTP_HOST and settings.EMAIL_FROM)
    return False


def build_link(path: str, token: str) -> str:
    # Fragment, not query string: browsers never send it to a server, so the
    # token stays out of access logs and Referer headers.
    return f"{settings.FRONTEND_BASE_URL.rstrip('/')}{path}#token={token}"


def send(to: str, subject: str, text: str) -> None:
    if not is_configured():
        raise EmailUnavailable("Email delivery is not configured")

    provider = settings.EMAIL_PROVIDER.lower()
    if provider == "console":
        print(f"--- DEV EMAIL to {to} ---\n{subject}\n\n{text}\n--- END ---", flush=True)
        return
    if provider == "resend":
        _send_resend(to, subject, text)
        return
    _send_smtp(to, subject, text)


def _send_resend(to: str, subject: str, text: str) -> None:
    try:
        response = httpx.post(
            RESEND_API_URL,
            headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}"},
            json={"from": settings.EMAIL_FROM, "to": [to], "subject": subject, "text": text},
            timeout=15.0,
        )
    except httpx.HTTPError as exc:
        raise EmailUnavailable("Email provider unreachable") from exc
    if response.status_code >= 300:
        raise EmailUnavailable(f"Email provider returned {response.status_code}")


def _send_smtp(to: str, subject: str, text: str) -> None:
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = settings.EMAIL_FROM, to, subject
    message.set_content(text)
    try:
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as smtp:
            smtp.starttls()
            if settings.SMTP_USERNAME:
                smtp.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
            smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        raise EmailUnavailable("SMTP delivery failed") from exc


def send_in_background(to: str, subject: str, text: str) -> None:
    """For BackgroundTasks: failures are logged without address or token."""
    try:
        send(to, subject, text)
    except EmailUnavailable as exc:
        logger.error("email_send_failed", extra={"reason": str(exc)})
