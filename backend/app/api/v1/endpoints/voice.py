import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.ai import intents
from app.api.v1.deps import get_current_user
from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.rate_limit import limiter
from app.database.session import get_db
from app.models.user import User
from app.schemas.voice import (
    InterpretRequest,
    Nickname,
    NicknameList,
    Transcript,
    TTSRequest,
    VoiceCommandCreate,
    VoiceCommandRead,
    VoiceSettingsRead,
    VoiceSettingsUpdate,
    WeatherRead,
)
from app.services import stt_service, tts_service, voice_service, weather_service

logger = get_logger(__name__)
settings = get_settings()
router = APIRouter(prefix="/voice", tags=["voice"])


# The endpoints that call a paid service take a signed-in user and a tighter
# rate limit, so nobody can run up a bill on the server's keys.
@router.post("/tts")
@limiter.limit(settings.RATE_LIMIT_VOICE)
def text_to_speech(
    request: Request, payload: TTSRequest, _user: User = Depends(get_current_user)
) -> Response:
    try:
        speech = tts_service.synthesize(payload.text, payload.language, payload.speed)
    except tts_service.TTSUnavailable as exc:
        logger.warning("tts_unavailable", extra={"reason": str(exc)})
        raise HTTPException(status_code=502, detail="Voice output is unavailable right now.") from exc
    return Response(
        content=speech.audio,
        media_type=speech.mime_type,
        headers={"Cache-Control": "no-store", "X-Voice-Provider": speech.provider},
    )


async def _audio_body(request: Request) -> bytes:
    """Reads the recording, giving up as soon as it is too long."""
    if not request.headers.get("content-type", "").startswith("audio/wav"):
        raise HTTPException(status_code=415, detail="Send the recording as audio/wav.")
    audio = bytearray()
    async for chunk in request.stream():
        audio += chunk
        if len(audio) > stt_service.MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="The recording is too long.")
    if len(audio) <= 44 or not audio.startswith(b"RIFF"):
        raise HTTPException(status_code=422, detail="The recording is empty.")
    return bytes(audio)


@router.post("/transcribe", response_model=Transcript)
@limiter.limit(settings.RATE_LIMIT_VOICE)
def transcribe(
    request: Request,
    language: str = Query(default="mixed", pattern="^(en|te|mixed)$"),
    user: User = Depends(get_current_user),
    audio: bytes = Depends(_audio_body),
    db: Session = Depends(get_db),
) -> Transcript:
    if not voice_service.get_settings(db, user.id).online_recognition:
        raise HTTPException(status_code=403, detail="Online speech recognition is turned off.")
    try:
        heard = stt_service.transcribe(audio, language)
        return Transcript(text=heard.text, confidence=heard.confidence, unclear=heard.unclear)
    except stt_service.STTUnavailable as exc:
        logger.warning("stt_unavailable", extra={"reason": str(exc)})
        raise HTTPException(status_code=502, detail="Speech recognition is unavailable right now.") from exc


@router.post("/interpret", response_model=intents.Interpretation)
@limiter.limit(settings.RATE_LIMIT_VOICE)
def interpret(
    request: Request, payload: InterpretRequest, _user: User = Depends(get_current_user)
) -> intents.Interpretation:
    try:
        return intents.interpret(payload.text)
    except intents.InterpreterUnavailable as exc:
        logger.warning("interpreter_unavailable", extra={"reason": str(exc)})
        raise HTTPException(status_code=502, detail="Ram's understanding is unavailable right now.") from exc


@router.get("/weather", response_model=WeatherRead)
@limiter.limit(settings.RATE_LIMIT_VOICE)
def weather(
    request: Request,
    place: str | None = Query(default=None, max_length=120),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    where = (place or "").strip() or voice_service.get_settings(db, user.id).weather_place
    if not where:
        raise HTTPException(status_code=422, detail="Set your city in voice settings first.")
    try:
        return weather_service.get_weather(where).as_dict()
    except weather_service.PlaceNotFound as exc:
        raise HTTPException(status_code=404, detail="That place wasn't found.") from exc
    except weather_service.WeatherUnavailable as exc:
        raise HTTPException(status_code=502, detail="Weather is unavailable right now.") from exc


@router.get("/settings", response_model=VoiceSettingsRead)
def read_settings(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> VoiceSettingsRead:
    return voice_service.get_settings(db, user.id)


@router.patch("/settings", response_model=VoiceSettingsRead)
def change_settings(
    payload: VoiceSettingsUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> VoiceSettingsRead:
    return voice_service.update_settings(db, user.id, payload)


@router.post("/commands", response_model=VoiceCommandRead | None)
def record_command(
    payload: VoiceCommandCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> VoiceCommandRead | None:
    return voice_service.record_command(db, user.id, payload)


@router.get("/commands", response_model=list[VoiceCommandRead])
def list_commands(
    limit: int = Query(default=50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[VoiceCommandRead]:
    return voice_service.list_commands(db, user.id, limit)


@router.delete("/commands", status_code=status.HTTP_204_NO_CONTENT)
def clear_commands(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> None:
    voice_service.clear_commands(db, user.id)


@router.delete("/commands/{command_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_command(
    command_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> None:
    try:
        voice_service.delete_command(db, user.id, command_id)
    except voice_service.NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/nicknames", response_model=list[Nickname])
def list_nicknames(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[Nickname]:
    return voice_service.list_nicknames(db, user.id)


@router.patch("/nicknames", response_model=list[Nickname])
def replace_nicknames(
    payload: NicknameList, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> list[Nickname]:
    try:
        return voice_service.replace_nicknames(db, user.id, payload.nicknames)
    except voice_service.BackupOffError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
