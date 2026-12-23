"""
Speech to text for voice commands (Groq Whisper).

The phone sends one finished command at a time, only when the user has chosen
online recognition. The audio is passed on from memory, never written to disk,
the database or the log.
"""
import math
from dataclasses import dataclass

import httpx

from app.core.config import get_settings

settings = get_settings()
GROQ_TRANSCRIPTION_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MAX_AUDIO_BYTES = 1_000_000  # 30 s of 16 kHz mono 16-bit audio
# Whisper uses this as a spelling hint. The names are ones it often mishears.
SPELLING_HINT = "Hey Ram. YouTube Music, WhatsApp, Instagram, open cheyyi, message pampinchu, entha."


# Below this the words are a guess. Chosen from how Whisper's own decoder
# judges itself (it retries below an average log-probability of -1, e^-1 =
# 0.37), with room above it. Not yet tuned on real commands: docs/VOICE.md.
UNCLEAR_BELOW = 0.5
# Whisper repeating itself compresses unusually well.
REPEATING_ABOVE = 2.4


@dataclass(frozen=True)
class Heard:
    text: str
    confidence: float
    unclear: bool


class STTUnavailable(RuntimeError):
    pass


def _judge(segments: list[dict]) -> tuple[float, bool]:
    """Average word probability over the recording, weighted by length."""
    weighted = [
        (max(0.1, float(s.get("end", 0)) - float(s.get("start", 0))), float(s.get("avg_logprob", 0))) for s in segments
    ]
    if not weighted:
        return 0.0, True
    mean = sum(length * value for length, value in weighted) / sum(length for length, _ in weighted)
    confidence = round(min(1.0, math.exp(mean)), 2)
    repeating = any(float(s.get("compression_ratio", 0)) > REPEATING_ABOVE for s in segments)
    return confidence, confidence < UNCLEAR_BELOW or repeating


def transcribe(audio: bytes, language: str) -> Heard:
    if not settings.GROQ_API_KEY:
        raise STTUnavailable("not configured")
    data = {
        "model": settings.STT_MODEL_NAME,
        "response_format": "verbose_json",
        "temperature": "0",
        "prompt": SPELLING_HINT,
    }
    # Mixed speech has no language code; let the model decide.
    if language in ("en", "te"):
        data["language"] = language
    try:
        response = httpx.post(
            GROQ_TRANSCRIPTION_URL,
            headers={"Authorization": f"Bearer {settings.GROQ_API_KEY}"},
            files={"file": ("command.wav", audio, "audio/wav")},
            data=data,
            timeout=20.0,
        )
    except httpx.HTTPError as exc:
        raise STTUnavailable("network error") from exc
    if response.status_code != 200:
        raise STTUnavailable(f"HTTP {response.status_code}")
    try:
        body = response.json()
        segments = body.get("segments") or []
        # Whisper invents text for silence. It also says when it thinks there
        # was no speech: believe it.
        if segments and all(float(s.get("no_speech_prob", 0)) > 0.6 for s in segments):
            return Heard("", 0.0, unclear=True)
        confidence, unclear = _judge(segments)
        return Heard(str(body["text"]).strip()[:1000], confidence, unclear)
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise STTUnavailable("unexpected response") from exc
