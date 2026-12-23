"""
Hear and time Ram's voice with your real keys.

    cd backend
    python -m scripts.voice_check                 # every provider with a key
    python -m scripts.voice_check google sarvam   # only these

Writes one file per provider and sentence to voice_check/, so you can play
them one after another, and prints how long each took. It uses your quota:
about 600 characters per provider.
"""
import sys
import time
from pathlib import Path

from app.services import tts_service

SENTENCES = {
    "en_greeting": ("en", "Yes. I'm listening."),
    "en_calm": ("en", "You said you would start at six. It's ten past. Five minutes is enough to begin."),
    "te_greeting": ("te", "చెప్పు. వింటున్నాను."),
    "te_mission": ("te", "ఈ రోజు నీ మిషన్ ఇంకా మిగిలి ఉంది. ముందు అది పూర్తి చెయ్యి."),
    "mixed_message": ("mixed", "Amma కి WhatsApp message తెరుస్తున్నాను. అక్కడ Send నొక్కు."),
}
SUFFIX = {"audio/wav": "wav", "audio/mpeg": "mp3"}


def main(only: list[str]) -> int:
    folder = Path("voice_check")
    folder.mkdir(exist_ok=True)
    spoken = 0
    for provider, speak in tts_service.PROVIDERS.items():
        if only and provider not in only:
            continue
        if not tts_service.is_configured(provider):
            print(f"{provider:11} no key set, skipped")
            continue
        for name, (language, text) in SENTENCES.items():
            if language not in tts_service.LANGUAGES[provider]:
                print(f"{provider:11} {name:14} doesn't speak this language")
                continue
            start = time.perf_counter()
            try:
                audio, mime = speak(text, language, 1.0)
            except (tts_service.TTSUnavailable, ValueError, KeyError, TypeError) as exc:
                print(f"{provider:11} {name:14} FAILED: {type(exc).__name__} {exc if isinstance(exc, tts_service.TTSUnavailable) else ''}")
                continue
            seconds = time.perf_counter() - start
            path = folder / f"{provider}_{name}.{SUFFIX.get(mime.split(';')[0], 'bin')}"
            path.write_bytes(audio)
            spoken += 1
            print(f"{provider:11} {name:14} {seconds:5.1f} s  {path}")
    print("\nListen for: deep but not muffled, calm, clear Telugu sounds (ణ, ళ, ఱ), English words said naturally.")
    return 0 if spoken else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
