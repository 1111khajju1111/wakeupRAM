/** Takes one spoken turn and turns it into words.
 *
 * Android: our own recording, checked against the voice profile first; then
 * online recognition if the user chose it, otherwise the phone's recogniser.
 * Browser: the browser's recogniser, with no voice check. */
import { voiceApi } from "../services/domainApi";
import { HeyRam, isAndroid, type HeardTurn } from "../services/native";
import { createSpeechRecognizer, isSpeechRecognitionSupported } from "../services/speech";
import type { Source, Turn } from "./engine";
import type { SpokenLanguage } from "./parser";
import { noteTiming } from "./timings";

/** Same keys as assistant.problem in the translations. */
export type ListeningProblem = "permission_denied" | "microphone_busy" | "unavailable" | "not_recognised" | "network";
export class ListeningError extends Error {
  problem: ListeningProblem;
  constructor(problem: ListeningProblem) {
    super(problem);
    this.name = "ListeningError";
    this.problem = problem;
  }
}

export interface ListenOptions {
  source: Exclude<Source, "typed">;
  language: SpokenLanguage;
  online: boolean;
  waitSeconds: number;
  /** Collect what followed "Hey Ram" instead of starting afresh. */
  afterWake?: boolean;
  onWords?: () => void;
}

export const canListen = (): boolean => isAndroid() || isSpeechRecognitionSupported();

/** Null when nobody said anything, or listening was cancelled. */
export async function listen(options: ListenOptions): Promise<Turn | null> {
  if (!isAndroid()) return listenInBrowser(options);
  let heard: HeardTurn;
  try {
    heard = await (options.afterWake ? HeyRam.takeWake() : HeyRam.listen({ waitSeconds: options.waitSeconds }));
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "cancelled") return null;
    throw new ListeningError(code === "permission_denied" || code === "microphone_busy" ? code : "unavailable");
  }
  if (!heard.heard) return null;
  options.onWords?.();
  try {
    const started = performance.now();
    const { text, unclear } = await words(heard.id, options);
    noteTiming({ voiceCheck: heard.speaker.checkMs, words: performance.now() - started });
    return text ? { text, unclear, source: options.source, speaker: heard.speaker.status, blocked: heard.speaker.blocked } : null;
  } finally {
    void HeyRam.forget().catch(() => undefined); // the recording has done its job
  }
}

async function words(id: number, { online, language }: ListenOptions): Promise<{ text: string; unclear: boolean }> {
  if (online) {
    try {
      const { wav } = await HeyRam.audio({ id });
      const bytes = Uint8Array.from(atob(wav), (character) => character.charCodeAt(0));
      return await voiceApi.transcribe(new Blob([bytes], { type: "audio/wav" }), language);
    } catch {
      // Offline, or the service is down: the phone may still manage.
    }
  }
  try {
    const { text, confidence } = await HeyRam.recognise({ id, language });
    // Most recognisers report no confidence; then the words are taken as they are.
    return { text, unclear: confidence !== undefined && confidence < 0.5 };
  } catch {
    throw new ListeningError(online ? "network" : "not_recognised");
  }
}

let browserTurn: (() => void) | null = null;

export function cancelListening(): void {
  if (isAndroid()) void HeyRam.cancel().catch(() => undefined);
  browserTurn?.();
}

function listenInBrowser({ source, language, waitSeconds, onWords }: ListenOptions): Promise<Turn | null> {
  if (!isSpeechRecognitionSupported()) return Promise.reject(new ListeningError("unavailable"));
  return new Promise((resolve, reject) => {
    let problem: ListeningProblem | null = null;
    const finish = (text: string | null) => {
      clearTimeout(timer);
      browserTurn = null;
      if (problem) reject(new ListeningError(problem));
      else resolve(text ? { text, source, speaker: "not_enrolled" } : null);
    };
    const recognizer = createSpeechRecognizer(language, {
      onInterimResult: () => clearTimeout(timer),
      onFinalResult: (text) => { onWords?.(); finish(text.trim()); },
      onError: (reason) => {
        if (reason === "permission_denied" || reason === "network") problem = reason;
        else if (reason !== "no_speech") problem = "unavailable";
      },
      onEnd: () => finish(null),
    });
    const timer = setTimeout(() => recognizer.stop(), waitSeconds * 1000);
    browserTurn = () => { recognizer.stop(); finish(null); };
    recognizer.start();
  });
}
