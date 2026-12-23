import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../store/AuthContext";
import { callsApi, conversationsApi } from "../../services/domainApi";
import { isAndroid } from "../../services/native";
import {
  beginVoiceCall,
  createSpeechRecognizer,
  isSpeechRecognitionSupported,
  microphoneAccess,
  openAppSettings,
  requestMicrophone,
  speak,
  stopSpeaking,
  registerSpeechAudio,
  unlockSpeechAudio,
  type CallLanguage,
  type SpeechErrorReason,
  type SpeechRecognizer,
} from "../../services/speech";
import {
  isRecordingSupported,
  startRecording,
  type ActiveRecording,
} from "../../services/callRecorder";
import type { VoiceCall } from "../../types/domain";
import { CallGlyph, type GlyphPhase } from "./CallGlyph";

// "microphone": explains why access is needed, before Android asks.
// "blocked": Android won't ask again, or there is no microphone.
type Screen = "setup" | "microphone" | "blocked" | "starting" | "active" | "ending" | "ended" | "error";
// Sub-state of the call itself once active — drives both the glyph
// animation and which controls make sense to show.
type CallPhase = "idle" | "listening" | "processing" | "speaking";

function formatTimer(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * The phone-call-like voice experience (section 13): a setup screen with a
 * recording opt-in, then an active call with the glyph, timer, mic/speaker
 * controls, end call, and a visible recording indicator. Listening and
 * speaking go through services/speech.ts (Android's recognizer in the app,
 * Web Speech in a browser), with typing as the fallback for both.
 *
 * Every function in the listen -> transcribe -> reply -> listen-again loop
 * below takes the active VoiceCall as an explicit parameter rather than
 * reading it from `call` state/closure. That's deliberate: the loop is
 * kicked off from `startCall` in the same tick the call is created, before
 * the state update from `setCall` has re-rendered the component, so a
 * closure over `call` state at that point would still see null. Threading
 * the object through explicitly avoids relying on render timing at all.
 */
export function CallScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [screen, setScreen] = useState<Screen>("setup");
  const [call, setCall] = useState<VoiceCall | null>(null);
  const [callPhase, setCallPhase] = useState<CallPhase>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [wantsRecording, setWantsRecording] = useState(false);
  const [isRecordingActive, setIsRecordingActive] = useState(false);
  const [savedRecordingReference, setSavedRecordingReference] = useState<string | null>(null);
  const [recordingFailed, setRecordingFailed] = useState(false);
  // Off when the user chose to type, so the microphone is never touched.
  const [useVoice, setUseVoice] = useState(isSpeechRecognitionSupported);
  const [manualDraft, setManualDraft] = useState("");
  // A real (non-"no_speech") recognition failure — permission denied, no
  // network, no mic hardware, or unknown. Section 27: "voice failures must
  // explain microphone, network, or audio-state problems," so this drives
  // a specific visible message plus the manual composer, rather than the
  // call silently going quiet. "no_speech" (an ordinary pause) never sets
  // this — see startListening's onEnd handler below.
  const [speechErrorReason, setSpeechErrorReason] = useState<SpeechErrorReason | null>(null);
  // Defaults to the profile's standing preference, but — unlike text chat —
  // a call can be started in a different language just for this call
  // without changing that global preference (section 13 explicitly asks
  // for a "mixed" Telugu-English option, which a Profile can never itself
  // be set to). See the language selector in the setup screen below.
  const [selectedLanguage, setSelectedLanguage] = useState<CallLanguage>(
    (user?.profile?.preferred_language as CallLanguage | undefined) ?? "en",
  );

  const recognizerRef = useRef<SpeechRecognizer | null>(null);
  const recognizerGenerationRef = useRef(0);
  // Set by onError, consumed by onEnd (which always fires after onerror in
  // the Web Speech API) — lets onEnd decide whether this was an ordinary
  // "no_speech" pause (silently restart) or a real failure (surface it,
  // don't auto-retry). Not component state: it's read-and-cleared within a
  // single recognizer lifecycle, never rendered directly.
  const lastSpeechErrorRef = useRef<SpeechErrorReason | null>(null);
  const activeRecordingRef = useRef<ActiveRecording | null>(null);
  const releaseVoiceRef = useRef<(() => Promise<void>) | null>(null);
  const callRef = useRef<VoiceCall | null>(null);
  const isMountedRef = useRef(true);
  const isMicMutedRef = useRef(isMicMuted);
  const isSpeakerMutedRef = useRef(isSpeakerMuted);
  const screenRef = useRef(screen);
  // Breaks the startListening <-> handleFinalTranscript circular reference
  // without either depending on component state for correctness.
  const handleFinalTranscriptRef = useRef<(text: string, activeCall: VoiceCall) => void>(() => {});
  const startListeningRef = useRef<(activeCall: VoiceCall) => void>(() => {});
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
  }, [isMicMuted]);
  useEffect(() => {
    isSpeakerMutedRef.current = isSpeakerMuted;
  }, [isSpeakerMuted]);
  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    registerSpeechAudio(audioRef.current);
    return () => registerSpeechAudio(null);
  }, []);

  const language: CallLanguage = selectedLanguage;
  const sttSupported = useVoice;
  const recordingSupported = isRecordingSupported();

  // ---- Call timer ----
  useEffect(() => {
    if (screen !== "active" || !call) return;
    const startedAt = new Date(call.started_at).getTime();
    const interval = setInterval(() => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(interval);
  }, [screen, call]);

  const stopListening = useCallback(() => {
    // Invalidate every callback belonging to the current recognizer before
    // stopping it. Web Speech may fire onerror/onend asynchronously.
    recognizerGenerationRef.current += 1;
    const recognizer = recognizerRef.current;
    recognizerRef.current = null;
    recognizer?.stop();
  }, []);

  const startListening = useCallback(
    (activeCall: VoiceCall) => {
      if (!sttSupported || isMicMutedRef.current || screenRef.current !== "active") return;

      stopListening();
      const generation = recognizerGenerationRef.current;
      setCallPhase("listening");
      setInterimTranscript("");
      lastSpeechErrorRef.current = null;
      let finalHandled = false;

      try {
        const recognizer = createSpeechRecognizer(language, {
          onInterimResult: (text) => {
            if (generation === recognizerGenerationRef.current && !finalHandled) {
              setInterimTranscript(text);
            }
          },
          onFinalResult: (text) => {
            if (generation !== recognizerGenerationRef.current || finalHandled) return;
            finalHandled = true;
            setSpeechErrorReason(null);
            handleFinalTranscriptRef.current(text, activeCall);
          },
          onError: (reason) => {
            if (generation === recognizerGenerationRef.current && !finalHandled) {
              lastSpeechErrorRef.current = reason;
            }
          },
          onEnd: () => {
            if (generation !== recognizerGenerationRef.current) return;
            const reason = lastSpeechErrorRef.current;
            lastSpeechErrorRef.current = null;

            if (finalHandled) return;

            if (reason === "no_speech") {
              if (screenRef.current === "active" && !isMicMutedRef.current) {
                window.setTimeout(() => {
                  if (generation === recognizerGenerationRef.current) startListeningRef.current(activeCall);
                }, 60);
              } else {
                setCallPhase("idle");
              }
              return;
            }

            if (reason) {
              setSpeechErrorReason(reason);
              setCallPhase("idle");
              return;
            }

            // Some Android WebViews stop recognition after a silence or an
            // internal lifecycle event without reporting an error. Re-arm it
            // only if this is still the active generation.
            if (screenRef.current === "active" && !isMicMutedRef.current) {
              window.setTimeout(() => {
                if (generation === recognizerGenerationRef.current) startListeningRef.current(activeCall);
              }, 60);
            }
          },
        });

        recognizerRef.current = recognizer;
        recognizer.start();
      } catch {
        recognizerRef.current = null;
        setSpeechErrorReason("audio_capture");
        setCallPhase("idle");
      }
    },
    [sttSupported, language, stopListening],
  );

  const handleFinalTranscript = useCallback(
    async (text: string, activeCall: VoiceCall) => {
      stopListening();
      setInterimTranscript("");
      if (!text.trim()) {
        if (screenRef.current === "active" && !isMicMutedRef.current) startListening(activeCall);
        return;
      }

      setCallPhase("processing");

      try {
        const exchange = await conversationsApi.sendMessage(activeCall.conversation_id, text);
        if (screenRef.current !== "active") return;

        if (!isSpeakerMutedRef.current) {
          setCallPhase("speaking");
          await speak(exchange.assistant_message.content, language);
        }

        if (screenRef.current === "active" && !isMicMutedRef.current) {
          startListening(activeCall);
        } else {
          setCallPhase("idle");
        }
      } catch {
        setCallPhase("idle");
        if (screenRef.current === "active" && !isMicMutedRef.current) {
          setSpeechErrorReason("network");
        }
      }
    },
    [stopListening, startListening, language],
  );

  useEffect(() => {
    handleFinalTranscriptRef.current = handleFinalTranscript;
    startListeningRef.current = startListening;
  }, [handleFinalTranscript, startListening]);

  /** Lets go of the microphone, recorder and voice, whatever state they're in. */
  const releaseAudio = useCallback(async () => {
    stopListening();
    stopSpeaking();
    const recording = activeRecordingRef.current;
    const release = releaseVoiceRef.current;
    activeRecordingRef.current = null;
    releaseVoiceRef.current = null;
    const saved = await recording?.stop().catch(() => null);
    await release?.().catch(() => undefined);
    return saved ?? null;
  }, [stopListening]);

  // ---- Starting the call ----
  const startCall = useCallback(async (withVoice: boolean) => {
    const records = wantsRecording && withVoice;
    setUseVoice(withVoice);
    setScreen("starting");
    screenRef.current = "starting";
    setSpeechErrorReason(null);
    setRecordingFailed(false);
    stopListening();
    stopSpeaking();
    await unlockSpeechAudio();
    try {
      if (withVoice) {
        releaseVoiceRef.current = await beginVoiceCall(() => {
          // A phone call came in or the user left the app. Wait for a tap
          // before listening again.
          stopListening();
          stopSpeaking();
          if (screenRef.current !== "active") return;
          setCallPhase("idle");
          setSpeechErrorReason("interrupted");
        });
      }
      const created = await callsApi.start({ language, recording_enabled: records });
      callRef.current = created;
      if (!isMountedRef.current) {
        // The user left while the call was being set up.
        await releaseAudio();
        void callsApi.end(created.id, {}).catch(() => undefined);
        return;
      }
      setCall(created);
      setElapsedSeconds(0);
      // Keep the ref in sync immediately. React state effects run later, and
      // startListening intentionally checks this ref to prevent stale
      // recognizer callbacks from starting after a call has ended.
      screenRef.current = "active";
      setScreen("active");

      if (records && recordingSupported && user) {
        try {
          activeRecordingRef.current = await startRecording(user.id);
          if (!isMountedRef.current) {
            await releaseAudio();
            return;
          }
          setIsRecordingActive(true);
        } catch {
          // The call goes on without it, and the user is told.
          setRecordingFailed(true);
        }
      }

      setCallPhase("idle");
      if (withVoice) startListeningRef.current(created);
    } catch {
      await releaseAudio();
      setScreen("error");
      screenRef.current = "error";
    }
  }, [language, wantsRecording, recordingSupported, user, stopListening, releaseAudio]);

  /** The Start button. Android asks for the microphone only after the screen
   * has said what it's for; a browser asks by itself. */
  async function requestStart() {
    if (!isAndroid()) return startCall(sttSupported);
    const access = await microphoneAccess();
    if (access === "granted") return startCall(true);
    setScreen(access === "prompt" ? "microphone" : "blocked");
  }

  async function allowMicrophone() {
    const access = await requestMicrophone();
    if (access === "granted") return startCall(true);
    setScreen(access === "prompt" ? "microphone" : "blocked");
  }

  // ---- Ending the call ----
  const endCall = useCallback(async () => {
    if (!call) return;
    setScreen("ending");
    screenRef.current = "ending";
    const wasRecording = activeRecordingRef.current !== null;
    const saved = await releaseAudio();
    setIsRecordingActive(false);
    setSavedRecordingReference(saved?.reference ?? null);
    if (wasRecording && !saved) setRecordingFailed(true);

    try {
      const ended = await callsApi.end(
        call.id,
        saved
          ? { recording_local_reference: saved.reference, recording_duration_seconds: saved.durationSeconds }
          : {},
      );
      setCall(ended);
    } catch {
      // Even if reporting the end-of-call metadata fails, the call is over
      // from the user's perspective — show the ended screen regardless.
    }
    setScreen("ended");
    screenRef.current = "ended";
  }, [call, releaseAudio]);

  // Release mic/recognizer/speech on unmount regardless of how the screen
  // was left (navigating away mid-call, browser back button, etc.) — a
  // hot microphone left running after the user leaves the screen would be
  // exactly the kind of unclear recording state section 13 rules out.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      const unfinished = screenRef.current === "active" ? callRef.current : null;
      screenRef.current = "ended";
      void releaseAudio();
      if (unfinished) void callsApi.end(unfinished.id, {}).catch(() => undefined);
    };
  }, [releaseAudio]);

  function toggleMic() {
    const next = !isMicMutedRef.current;
    isMicMutedRef.current = next;
    setIsMicMuted(next);

    if (next) {
      stopListening();
      setCallPhase("idle");
      return;
    }

    if (screenRef.current === "active" && call) {
      setSpeechErrorReason(null);
      startListening(call);
    }
  }

  function toggleSpeaker() {
    const next = !isSpeakerMutedRef.current;
    isSpeakerMutedRef.current = next;
    setIsSpeakerMuted(next);

    if (next) {
      stopSpeaking();
      if (screenRef.current === "active" && call && !isMicMutedRef.current) {
        startListening(call);
      }
    }
  }

  function retryVoice() {
    if (!call) return;
    setSpeechErrorReason(null);
    if (!isMicMutedRef.current && screenRef.current === "active") {
      startListening(call);
    }
  }

  async function handleManualSend(event: FormEvent) {
    event.preventDefault();
    if (!manualDraft.trim() || !call) return;
    const text = manualDraft.trim();
    setManualDraft("");
    await handleFinalTranscript(text, call);
  }

  const glyphPhase: GlyphPhase =
    callPhase === "listening"
      ? "listening"
      : callPhase === "processing"
        ? "processing"
        : callPhase === "speaking"
          ? "speaking"
          : "idle";

  return (
    <main className="call-screen">
      <audio ref={audioRef} aria-hidden="true" />
      {screen === "setup" && (
        <div className="call-screen__setup">
          <CallGlyph phase="idle" />
          <h1>{t("call.title")}</h1>
          {!sttSupported && <p className="call-screen__note">{t("call.noVoiceSupportNote")}</p>}
          <div className="call-screen__language-select">
            <span>{t("call.languageLabel")}</span>
            <div className="call-screen__language-options">
              {(["en", "te", "mixed"] as CallLanguage[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`call-screen__language-option ${
                    selectedLanguage === option ? "call-screen__language-option--active" : ""
                  }`}
                  onClick={() => setSelectedLanguage(option)}
                >
                  {t(`call.language.${option}`)}
                </button>
              ))}
            </div>
          </div>
          {recordingSupported && (
            <label className="call-screen__recording-toggle">
              <input
                type="checkbox"
                checked={wantsRecording}
                onChange={(event) => setWantsRecording(event.target.checked)}
              />
              {t("call.enableRecording")}
            </label>
          )}
          {wantsRecording && <p className="call-screen__note">{t("call.recordingNote")}</p>}
          <button type="button" className="call-screen__start-button" onClick={() => void requestStart()}>
            {t("call.startCall")}
          </button>
          <button type="button" className="call-screen__cancel-link" onClick={() => navigate("/")}>
            {t("common.cancel")}
          </button>
        </div>
      )}

      {(screen === "microphone" || screen === "blocked") && (
        <div className="call-screen__setup">
          <CallGlyph phase="idle" />
          <h1>{t("call.microphoneTitle")}</h1>
          <p>{t(screen === "microphone" ? "call.microphoneWhy" : "call.microphoneBlocked")}</p>
          <button
            type="button"
            className="call-screen__start-button"
            onClick={() => void (screen === "microphone" ? allowMicrophone() : openAppSettings().then(() => setScreen("setup")))}
          >
            {t(screen === "microphone" ? "call.allowMicrophone" : "call.openSettings")}
          </button>
          <button type="button" className="call-screen__cancel-link" onClick={() => void startCall(false)}>
            {t("call.typeInstead")}
          </button>
        </div>
      )}

      {screen === "starting" && (
        <div className="call-screen__setup">
          <CallGlyph phase="idle" />
          <p className="empty-state">{t("common.loading")}</p>
        </div>
      )}

      {screen === "error" && (
        <div className="call-screen__setup">
          <p className="empty-state empty-state--error">{t("common.somethingWentWrong")}</p>
          <button type="button" onClick={() => setScreen("setup")}>
            {t("common.retry")}
          </button>
        </div>
      )}

      {(screen === "active" || screen === "ending") && call && (
        <div className="call-screen__active">
          <div className="call-screen__header">
            <span className="call-screen__caller">{t("call.callerName")}</span>
            <span className="call-screen__timer">{formatTimer(elapsedSeconds)}</span>
            {isRecordingActive && (
              <span className="call-screen__recording-indicator" aria-label={t("call.recordingIndicator")}>
                ● {t("call.recordingIndicator")}
              </span>
            )}
          </div>

          <CallGlyph phase={glyphPhase} />

          <p className="call-screen__status">
            {callPhase === "listening" && (interimTranscript || t("call.listening"))}
            {callPhase === "processing" && t("call.thinking")}
            {callPhase === "speaking" && t("call.speaking")}
            {callPhase === "idle" && !speechErrorReason && t("call.idle")}
          </p>

          {speechErrorReason && (
            <div className="call-screen__speech-error" role="alert">
              <p>{t(`call.speechError.${speechErrorReason}`)}</p>
              {speechErrorReason === "permission_denied" && isAndroid() && (
                <button type="button" onClick={() => void openAppSettings()}>{t("call.openSettings")}</button>
              )}
              {sttSupported && speechErrorReason !== "permission_denied" && speechErrorReason !== "unavailable" && (
                <button type="button" onClick={retryVoice}>
                  {t("call.tryVoiceAgain")}
                </button>
              )}
            </div>
          )}

          {recordingFailed && <p className="call-screen__note" role="status">{t("call.recordingFailed")}</p>}

          {(!sttSupported || speechErrorReason) && (
            <form onSubmit={handleManualSend} className="call-screen__manual-composer">
              <input
                type="text"
                value={manualDraft}
                onChange={(event) => setManualDraft(event.target.value)}
                placeholder={t("talk.composerPlaceholder")}
                aria-label={t("talk.composerPlaceholder")}
              />
              <button type="submit" disabled={!manualDraft.trim()}>
                {t("talk.send")}
              </button>
            </form>
          )}

          <div className="call-screen__controls">
            {sttSupported && (
              <button
                type="button"
                className={`call-screen__control ${isMicMuted ? "call-screen__control--muted" : ""}`}
                onClick={toggleMic}
              >
                {isMicMuted ? t("call.unmute") : t("call.mute")}
              </button>
            )}
            <button
              type="button"
              className={`call-screen__control ${isSpeakerMuted ? "call-screen__control--muted" : ""}`}
              onClick={toggleSpeaker}
            >
              {isSpeakerMuted ? t("call.speakerOff") : t("call.speakerOn")}
            </button>
            <button
              type="button"
              className="call-screen__end-button"
              disabled={screen === "ending"}
              onClick={() => void endCall()}
            >
              {t("call.endCall")}
            </button>
          </div>
        </div>
      )}

      {screen === "ended" && call && (
        <div className="call-screen__setup">
          <CallGlyph phase="idle" />
          <h1>{t("call.callEnded")}</h1>
          <p className="call-screen__summary">
            {t("call.callDuration")}: {formatTimer(call.duration_seconds ?? elapsedSeconds)}
          </p>
          {savedRecordingReference && <p className="call-screen__summary">{t("call.recordingSaved")}</p>}
          {recordingFailed && <p className="call-screen__summary">{t("call.recordingFailed")}</p>}
          <button type="button" className="call-screen__start-button" onClick={() => navigate("/")}>
            {t("nav.home")}
          </button>
        </div>
      )}
    </main>
  );
}
