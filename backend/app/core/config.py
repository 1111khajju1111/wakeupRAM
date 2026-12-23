"""
Central application configuration.

Everything here is sourced from environment variables (via .env in dev).
No secrets, URLs, or environment-specific values are ever hardcoded in code —
per the Wake Up Ram zero-hardcoding requirement.
"""
from functools import lru_cache
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    ENVIRONMENT: str = "development"
    DEBUG: bool = False

    DATABASE_URL: str
    DATABASE_SSL_MODE: str = "prefer"

    JWT_SECRET_KEY: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    CORS_ALLOWED_ORIGINS: str = ""

    RATE_LIMIT_DEFAULT: str = "100/minute"
    RATE_LIMIT_AUTH: str = "10/minute"
    RATE_LIMIT_EMAIL: str = "5/hour"
    RATE_LIMIT_VOICE: str = "40/minute"
    # Name of a header the hosting proxy always overwrites with the caller's
    # address (Render: cf-connecting-ip). Empty = use the socket address.
    CLIENT_IP_HEADER: str = ""

    # --- Transactional email (verification, reset, deletion links) ---
    EMAIL_PROVIDER: str = "none"  # none | console | smtp | resend
    EMAIL_FROM: str = ""
    RESEND_API_KEY: str = ""
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    REQUIRE_EMAIL_VERIFICATION: bool = False
    EMAIL_VERIFICATION_EXPIRE_HOURS: int = 48
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30
    ACCOUNT_DELETION_EXPIRE_MINUTES: int = 60

    # --- Notification scheduler ---
    SCHEDULER_ENABLED: bool = False
    SCHEDULER_INTERVAL_MINUTES: int = 5
    NOTIFICATION_EXPIRE_HOURS: int = 24

    AI_PROVIDER: str = "groq"
    GROQ_API_KEY: str = ""
    AI_MODEL_NAME: str = "openai/gpt-oss-120b"
    AI_MAX_TOKENS: int = 1024
    AI_DEFAULT_MODE: str = "adaptive"
    AI_MEMORY_RETRIEVAL_LIMIT: int = 20

    # --- Ram's speaking voice ---
    TTS_PROVIDER: str = "google"  # google | elevenlabs | sarvam | groq
    TTS_FALLBACK_PROVIDERS: str = "sarvam,elevenlabs,groq"  # only those with keys are used
    TTS_TIMEOUT_SECONDS: float = 20.0
    TTS_MODEL_NAME: str = "gemini-3.1-flash-tts-preview"
    TTS_GOOGLE_VOICE: str = "Algenib"
    GOOGLE_API_KEY: str = ""
    ELEVENLABS_API_KEY: str = ""
    ELEVENLABS_VOICE_ID: str = ""
    ELEVENLABS_MODEL: str = "eleven_v3"
    SARVAM_API_KEY: str = ""
    SARVAM_MODEL: str = "bulbul:v3"
    SARVAM_SPEAKER: str = "shubh"
    GROQ_TTS_MODEL: str = "canopylabs/orpheus-v1-english"
    GROQ_TTS_VOICE: str = "daniel"

    # --- Understanding voice commands (uses GROQ_API_KEY) ---
    STT_MODEL_NAME: str = "whisper-large-v3"

    # Where emailed links point. Set per environment; never a production default.
    FRONTEND_BASE_URL: str = ""

    @property
    def cors_origins_list(self) -> List[str]:
        return [origin.strip() for origin in self.CORS_ALLOWED_ORIGINS.split(",") if origin.strip()]

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT.lower() == "production"


@lru_cache
def get_settings() -> "Settings":
    # lru_cache means the .env / environment is read once per process,
    # which is fine because env vars don't change at runtime in a deployed container.
    return Settings()
