"""
Ram's speaking voice.

One provider speaks a reply; if it fails, the next configured one that can
handle the language is tried, and if all fail the caller gets TTSUnavailable
and the app shows the text. Keys stay on the server.

Every voice used here is a stock voice the provider licenses for use. The
delivery instructions ask for an original character and never name a person:
do not point ELEVENLABS_VOICE_ID at a clone of a real person or character.

  google      English, Telugu, mixed. Follows delivery instructions.
  elevenlabs  English, Telugu, mixed. Needs a voice id from your account.
  sarvam      Indian English, Telugu, mixed. Built for Indian languages.
  groq        English only (Orpheus), 200 characters a request, no speed control.
"""
import base64
import io
import re
import wave
from collections.abc import Callable
from dataclasses import dataclass

import httpx

from app.core.config import get_settings

settings = get_settings()

GOOGLE_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
ELEVENLABS_URL = "https://api.elevenlabs.io/v1/text-to-speech"
SARVAM_URL = "https://api.sarvam.ai/text-to-speech"
GROQ_SPEECH_URL = "https://api.groq.com/openai/v1/audio/speech"
GROQ_MAX_CHARS = 200
SARVAM_MAX_CHARS = 2500

DELIVERY = (
    "A mature male voice: deep, warm and unhurried. Calm authority, steady breath, short natural pauses, "
    "slight intensity without shouting. An original voice: do not imitate any real person, actor or character."
)


class TTSUnavailable(RuntimeError):
    """The message never contains provider output: it can hold account details."""


@dataclass(frozen=True)
class Speech:
    audio: bytes
    mime_type: str
    provider: str


def _post(url: str, **kwargs) -> httpx.Response:
    try:
        response = httpx.post(url, timeout=settings.TTS_TIMEOUT_SECONDS, **kwargs)
    except httpx.HTTPError as exc:
        raise TTSUnavailable("network error") from exc
    if response.status_code != 200:
        raise TTSUnavailable(f"HTTP {response.status_code}")
    return response


def _language_instruction(language: str) -> str:
    if language == "te":
        return "Speak natural conversational Telugu. Keep English technical words in English."
    if language == "mixed":
        return "Speak natural Telugu-English code-switching, as friends in Andhra do."
    return "Speak natural English with a clear Indian rhythm."


def _pace_instruction(speed: float) -> str:
    if speed < 0.9:
        return "Speak slowly."
    if speed > 1.15:
        return "Speak a little faster than usual."
    return ""


def _google(text: str, language: str, speed: float) -> tuple[bytes, str]:
    prompt = (
        f"{DELIVERY} {_language_instruction(language)} {_pace_instruction(speed)} "
        "Speak only the response below, exactly as written.\n\n"
        f"Response:\n{text}"
    )
    body = _post(
        GOOGLE_INTERACTIONS_URL,
        headers={"x-goog-api-key": settings.GOOGLE_API_KEY},
        json={
            "model": settings.TTS_MODEL_NAME.strip(),
            "input": prompt,
            "response_format": {"type": "audio", "mime_type": "audio/wav"},
            "generation_config": {"speech_config": [{"voice": settings.TTS_GOOGLE_VOICE}]},
        },
    ).json()
    output = body["output_audio"]
    return base64.b64decode(output["data"]), output.get("mime_type", "audio/wav")


def _elevenlabs(text: str, language: str, speed: float) -> tuple[bytes, str]:
    del language  # the model detects it, including mid-sentence switches
    response = _post(
        f"{ELEVENLABS_URL}/{settings.ELEVENLABS_VOICE_ID}",
        headers={"xi-api-key": settings.ELEVENLABS_API_KEY},
        params={"output_format": "mp3_44100_128"},
        json={
            "text": text,
            "model_id": settings.ELEVENLABS_MODEL,
            "voice_settings": {"speed": max(0.7, min(1.2, speed))},
        },
    )
    return response.content, "audio/mpeg"


def _sarvam(text: str, language: str, speed: float) -> tuple[bytes, str]:
    body = _post(
        SARVAM_URL,
        headers={"api-subscription-key": settings.SARVAM_API_KEY},
        json={
            "text": text[:SARVAM_MAX_CHARS],
            "language_code": "en-IN" if language == "en" else "te-IN",
            "model": settings.SARVAM_MODEL,
            "speaker": settings.SARVAM_SPEAKER,
            "pace": max(0.5, min(2.0, speed)),
        },
    ).json()
    return _join_wavs([base64.b64decode(part) for part in body["audios"]]), "audio/wav"


def _groq(text: str, language: str, speed: float) -> tuple[bytes, str]:
    del language, speed
    parts = [
        _post(
            GROQ_SPEECH_URL,
            headers={"Authorization": f"Bearer {settings.GROQ_API_KEY}"},
            json={
                "model": settings.GROQ_TTS_MODEL,
                "input": chunk,
                "voice": settings.GROQ_TTS_VOICE,
                "response_format": "wav",
            },
        ).content
        for chunk in split_text(text, GROQ_MAX_CHARS)
    ]
    return _join_wavs(parts), "audio/wav"


def split_text(text: str, limit: int) -> list[str]:
    """Splits at sentence ends, then at spaces, so no piece exceeds the limit."""
    pieces: list[str] = []
    for sentence in re.split(r"(?<=[.!?।])\s+", text.strip()):
        while len(sentence) > limit:
            cut = sentence.rfind(" ", 0, limit + 1)
            cut = cut if cut > 0 else limit
            pieces.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if pieces and len(pieces[-1]) + 1 + len(sentence) <= limit:
            pieces[-1] = f"{pieces[-1]} {sentence}"
        elif sentence:
            pieces.append(sentence)
    return pieces


def _join_wavs(parts: list[bytes]) -> bytes:
    if not parts:
        raise TTSUnavailable("empty audio")
    if len(parts) == 1:
        return parts[0]
    joined = io.BytesIO()
    with wave.open(joined, "wb") as out:
        for index, part in enumerate(parts):
            with wave.open(io.BytesIO(part), "rb") as source:
                if index == 0:
                    out.setnchannels(source.getnchannels())
                    out.setsampwidth(source.getsampwidth())
                    out.setframerate(source.getframerate())
                out.writeframes(source.readframes(source.getnframes()))
    return joined.getvalue()


Synthesizer = Callable[[str, str, float], tuple[bytes, str]]
PROVIDERS: dict[str, Synthesizer] = {
    "google": _google, "elevenlabs": _elevenlabs, "sarvam": _sarvam, "groq": _groq,
}
LANGUAGES = {
    "google": {"en", "te", "mixed"},
    "elevenlabs": {"en", "te", "mixed"},
    "sarvam": {"en", "te", "mixed"},
    "groq": {"en"},
}


def is_configured(provider: str) -> bool:
    return {
        "google": bool(settings.GOOGLE_API_KEY),
        "elevenlabs": bool(settings.ELEVENLABS_API_KEY and settings.ELEVENLABS_VOICE_ID),
        "sarvam": bool(settings.SARVAM_API_KEY),
        "groq": bool(settings.GROQ_API_KEY),
    }.get(provider, False)


def provider_order(language: str) -> list[str]:
    names = [settings.TTS_PROVIDER, *settings.TTS_FALLBACK_PROVIDERS.split(",")]
    order: list[str] = []
    for name in (n.strip().lower() for n in names):
        if name in LANGUAGES and language in LANGUAGES[name] and is_configured(name) and name not in order:
            order.append(name)
    return order


def synthesize(text: str, language: str, speed: float = 1.0) -> Speech:
    failures = []
    for name in provider_order(language):
        try:
            audio, mime_type = PROVIDERS[name](text.strip(), language, speed)
            if not audio:
                raise TTSUnavailable("empty audio")
            return Speech(audio=audio, mime_type=mime_type, provider=name)
        except TTSUnavailable as exc:
            failures.append(f"{name}: {exc}")
        except (ValueError, KeyError, TypeError, AttributeError, EOFError, wave.Error):
            failures.append(f"{name}: unexpected response")
    raise TTSUnavailable("; ".join(failures) or "no voice provider is configured for this language")
