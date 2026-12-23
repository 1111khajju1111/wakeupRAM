import type { PluginListenerHandle } from "@capacitor/core";
import { voiceApi } from "./domainApi";
import { isAndroid, VoiceNative } from "./native";

/**
 * Voice adapters for Wake Up Ram.
 *
 * Listening: the browser's SpeechRecognition on the web; Android's recognizer
 * through VoiceNativePlugin.kt in the app, because Android's WebView has none.
 * Speaking: the backend voice first, then the device's own.
 * Turns are whole utterances over HTTPS. Nothing here streams. Playback is kept on one persistent
 * HTMLAudioElement so Android/WebView output is predictable and can be
 * stopped immediately when the user mutes the speaker or ends a call.
 */
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

export type CallLanguage = "en" | "te" | "mixed";

const RECOGNITION_LOCALE: Record<CallLanguage, string> = {
  en: "en-IN",
  te: "te-IN",
  mixed: "en-IN",
};

export function isSpeechRecognitionSupported(): boolean {
  if (isAndroid()) return true; // a missing recognizer is reported when listening starts
  return typeof window !== "undefined" && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export type SpeechErrorReason =
  | "permission_denied"
  | "network"
  | "no_speech"
  | "audio_capture"
  | "interrupted"
  | "unavailable"
  | "unknown";

const NATIVE_REASONS: readonly string[] = [
  "permission_denied", "network", "no_speech", "audio_capture", "unavailable",
];

function nativeReason(reason: unknown): SpeechErrorReason {
  return typeof reason === "string" && NATIVE_REASONS.includes(reason) ? (reason as SpeechErrorReason) : "unknown";
}

// ---- Microphone access ----

/** prompt: ask (after explaining). blocked: only Android Settings can change it. */
export type MicrophoneAccess = "granted" | "prompt" | "blocked" | "missing";

export async function microphoneAccess(): Promise<MicrophoneAccess> {
  if (!isAndroid()) return "prompt"; // the browser asks by itself when listening starts
  if (!(await VoiceNative.availability()).microphone) return "missing";
  const { microphone } = await VoiceNative.checkPermissions();
  if (microphone === "granted") return "granted";
  return microphone === "denied" ? "blocked" : "prompt";
}

export async function requestMicrophone(): Promise<MicrophoneAccess> {
  if (isAndroid()) await VoiceNative.requestPermissions();
  return microphoneAccess();
}

export async function openAppSettings(): Promise<void> {
  if (isAndroid()) await VoiceNative.openAppSettings();
}

// ---- Call lifetime ----

/** Resolves to the cleanup that must run when the call ends, however it ends:
 * it releases the microphone even if a listening turn is still starting. */
export async function beginVoiceCall(onInterrupted: () => void): Promise<() => Promise<void>> {
  if (!isAndroid()) return async () => {};
  const handle = await VoiceNative.addListener("interrupted", onInterrupted);
  try {
    await VoiceNative.beginCall();
  } catch (error) {
    await handle.remove();
    throw error;
  }
  return async () => {
    await handle.remove();
    await VoiceNative.endCall();
  };
}

// ---- Listening ----

function normalizeRecognitionError(rawError: string): SpeechErrorReason | null {
  switch (rawError) {
    case "not-allowed":
    case "service-not-allowed":
      return "permission_denied";
    case "network":
      return "network";
    case "no-speech":
      return "no_speech";
    case "audio-capture":
      return "audio_capture";
    case "aborted":
      return null;
    default:
      return "unknown";
  }
}

export interface SpeechRecognizerHandlers {
  onInterimResult?: (transcript: string) => void;
  onFinalResult: (transcript: string) => void;
  onError?: (reason: SpeechErrorReason) => void;
  onEnd?: () => void;
}

export interface SpeechRecognizer {
  start(): void;
  stop(): void;
}

export function createSpeechRecognizer(
  language: CallLanguage,
  handlers: SpeechRecognizerHandlers,
): SpeechRecognizer {
  if (isAndroid()) return createNativeRecognizer(language, handlers);
  const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!Ctor) throw new Error("SpeechRecognition is not supported in this environment.");

  const recognition = new Ctor();
  recognition.lang = RECOGNITION_LOCALE[language];
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const transcript = result[0].transcript.trim();
      if (!transcript) continue;
      if (result.isFinal) handlers.onFinalResult(transcript);
      else handlers.onInterimResult?.(transcript);
    }
  };

  recognition.onerror = (event) => {
    const reason = normalizeRecognitionError(event.error);
    if (reason) handlers.onError?.(reason);
  };

  recognition.onend = () => handlers.onEnd?.();

  return {
    start: () => recognition.start(),
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // Browser/WebView can throw InvalidStateError when it has already
        // ended. Stopping the call must remain idempotent.
      }
    },
  };
}

/** Android ends a turn by itself after a pause; onEnd fires exactly once per
 * start, as in the browser API. After stop() nothing fires. */
function createNativeRecognizer(language: CallLanguage, handlers: SpeechRecognizerHandlers): SpeechRecognizer {
  let stopped = false;
  let handles: Promise<PluginListenerHandle[]> | null = null;

  const release = () => {
    const current = handles;
    handles = null;
    void current?.then((list) => list.forEach((handle) => void handle.remove()));
  };
  const finish = (reason?: SpeechErrorReason) => {
    if (stopped) return;
    stopped = true;
    release();
    if (reason) handlers.onError?.(reason);
    handlers.onEnd?.();
  };
  const whileActive = (run: () => void) => {
    if (!stopped) run();
  };

  return {
    start: () => {
      handles = Promise.all([
        VoiceNative.addListener("partial", ({ text }) => whileActive(() => handlers.onInterimResult?.(text))),
        VoiceNative.addListener("final", ({ text }) => whileActive(() => handlers.onFinalResult(text))),
        VoiceNative.addListener("error", ({ reason }) => whileActive(() => handlers.onError?.(nativeReason(reason)))),
        VoiceNative.addListener("end", () => finish()),
      ]);
      void handles.then(async () => {
        if (stopped) return;
        try {
          await VoiceNative.startListening({ language });
          // stop() may have run while Android was starting up.
          if (stopped) await VoiceNative.stopListening();
        } catch (error) {
          finish(nativeReason((error as { code?: unknown }).code));
        }
      });
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      release();
      void VoiceNative.stopListening();
    },
  };
}

// ---- Speaking ----

let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let audioUnlocked = false;
let playbackGeneration = 0;

export function registerSpeechAudio(audio: HTMLAudioElement | null): void {
  if (activeAudio && activeAudio !== audio) {
    try { activeAudio.pause(); } catch { /* noop */ }
    activeAudio.removeAttribute("src");
    activeAudio.load();
  }
  activeAudio = audio;
  audioUnlocked = false;
  if (!audio) return;

  audio.preload = "auto";
  audio.autoplay = false;
  audio.controls = false;
  audio.muted = false;
  audio.volume = 1;
  audio.setAttribute("playsinline", "true");
}

/** Prime the persistent audio element during the user's Start Call gesture. */
export async function unlockSpeechAudio(): Promise<void> {
  if (!activeAudio || audioUnlocked) return;

  const audio = activeAudio;
  const silentWav =
    "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=";

  try {
    audio.src = silentWav;
    audio.muted = true;
    await audio.play();
    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;
    audio.removeAttribute("src");
    audio.load();
    audioUnlocked = true;
  } catch {
    audio.muted = false;
    audio.removeAttribute("src");
    audio.load();
    // Browser policy may refuse autoplay. TTS will still try normal playback.
    audioUnlocked = false;
  }
}

/**
 * Speak one assistant response. Calling stopSpeaking invalidates the current
 * playback even if the network request is still in flight.
 */
export interface SpeakingStyle {
  speed?: number;
  volume?: number;
  /** How long to wait for the server's voice before the phone's own speaks. */
  patienceMs?: number;
  /** Keep this line on the device, so it's instant every time. Only for fixed
   * lines that say nothing about the user. */
  keep?: boolean;
  /** Called when the voice is first heard. */
  onStart?: () => void;
}

const keptVoices = () => caches.open("ram-voice-1");
const keptKey = (key: string) => `/voice/${encodeURIComponent(key)}`;

/** After one slow answer the phone's voice is used for a minute, instead of
 * making every sentence wait. */
let serverVoiceSlowUntil = 0;

async function voiceWithin(request: Promise<Blob>, patienceMs: number | undefined): Promise<Blob> {
  if (patienceMs === undefined) return request;
  request.catch(() => undefined); // it may still fail after we stopped waiting
  if (Date.now() < serverVoiceSlowUntil) patienceMs = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (patienceMs) serverVoiceSlowUntil = Date.now() + 60_000;
      reject(new Error("The server's voice took too long."));
    }, patienceMs);
  });
  return Promise.race([request, late]).finally(() => clearTimeout(timer));
}

/** "Yes. I'm listening." shouldn't need the server each time it's said. */
const spokenBefore = new Map<string, Blob>();
async function voiceFor(text: string, language: CallLanguage, { speed = 1, keep = false }: SpeakingStyle): Promise<Blob> {
  const key = `${language}|${speed}|${text}`;
  const known = spokenBefore.get(key);
  if (known) return known;
  if (keep) {
    const kept = await keptVoices().then((cache) => cache.match(keptKey(key))).catch(() => undefined);
    if (kept) return kept.blob();
  }
  const blob = await voiceApi.tts(text, language, speed);
  if (keep) void keptVoices().then((cache) => cache.put(keptKey(key), new Response(blob))).catch(() => undefined);
  // Only fixed phrases are short; personal answers with digits are never kept.
  if (text.length <= 60 && !/\d/.test(text)) {
    if (spokenBefore.size >= 30) spokenBefore.delete(spokenBefore.keys().next().value!);
    spokenBefore.set(key, blob);
  }
  return blob;
}

/** A long reply is spoken sentence by sentence: the first one plays while the
 * next is being made, so Ram starts sooner. Short sentences stay together, so
 * he doesn't sound chopped and requests stay few. */
export function speechPieces(text: string): string[] {
  const pieces: string[] = [];
  for (const sentence of text.trim().split(/(?<=[.!?।…])\s+/)) {
    const last = pieces.at(-1);
    const roomy = pieces.length <= 1 ? 40 : 160; // the first piece may be short
    if (last !== undefined && last.length < roomy) pieces[pieces.length - 1] = `${last} ${sentence}`;
    else if (sentence) pieces.push(sentence);
  }
  return pieces;
}

function play(audio: HTMLAudioElement, blob: Blob, volume: number, onStart?: () => void): Promise<void> {
  if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
  activeAudioUrl = URL.createObjectURL(blob);
  audio.src = activeAudioUrl;
  audio.currentTime = 0;
  audio.muted = false;
  audio.volume = volume;
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("Audio playback failed."));
    audio.onended = () => resolve();
    audio.onerror = fail;
    void audio.play().then(onStart, fail);
  });
}

/** The phone's or browser's own voice. */
async function speakLocally(text: string, language: CallLanguage, isCurrent: () => boolean): Promise<void> {
  if (isAndroid()) return VoiceNative.speak({ text, language });
  if (!isSpeechSynthesisSupported()) throw new Error("No voice is available.");
  return new Promise<void>((resolve) => {
    if (!isCurrent()) return resolve();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = RECOGNITION_LOCALE[language];
    utterance.onend = () => resolve();
    utterance.onerror = () => resolve();
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  });
}

export async function speak(text: string, language: CallLanguage, onEnd?: () => void, style: SpeakingStyle = {}): Promise<void> {
  const pieces = speechPieces(text);
  if (pieces.length === 0) {
    onEnd?.();
    return;
  }

  const generation = ++playbackGeneration;
  const isCurrent = () => generation === playbackGeneration;
  stopActiveAudio(false);

  const request = (index: number): Promise<Blob> | undefined => {
    const blob = pieces[index] && voiceFor(pieces[index], language, style);
    if (blob) blob.catch(() => undefined); // dealt with when its turn comes
    return blob || undefined;
  };
  let index = 0;
  try {
    let next = request(0);
    for (; index < pieces.length; index += 1) {
      const blob = await voiceWithin(next!, style.patienceMs);
      if (!isCurrent()) return;
      if (!activeAudio) throw new Error("No persistent audio element is registered.");
      next = request(index + 1);
      await play(activeAudio, blob, style.volume ?? 1, index === 0 ? style.onStart : undefined);
      if (!isCurrent()) return;
    }
  } catch {
    if (!isCurrent()) return;
    if (index === 0) style.onStart?.();
    // What has been said isn't said again.
    await speakLocally(pieces.slice(index).join(" "), language, isCurrent);
  } finally {
    if (isCurrent() && activeAudioUrl) {
      URL.revokeObjectURL(activeAudioUrl);
      activeAudioUrl = null;
      if (activeAudio) {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.removeAttribute("src");
        activeAudio.load();
      }
    }
  }
  if (isCurrent()) onEnd?.();
}

function stopActiveAudio(invalidate: boolean): void {
  if (invalidate) playbackGeneration += 1;
  if (isAndroid()) void VoiceNative.stopSpeaking();
  else if (isSpeechSynthesisSupported()) window.speechSynthesis.cancel();
  if (activeAudio) {
    try { activeAudio.pause(); } catch { /* noop */ }
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.removeAttribute("src");
    activeAudio.load();
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
}

export function stopSpeaking(): void {
  stopActiveAudio(true);
}
