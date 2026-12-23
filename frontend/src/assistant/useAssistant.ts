import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Preferences } from "@capacitor/preferences";
import { voiceApi } from "../services/domainApi";
import { HeyRam, isAndroid } from "../services/native";
import { registerSpeechAudio, speak, stopSpeaking, unlockSpeechAudio } from "../services/speech";
import type { VoiceSettings } from "../types/domain";
import { androidPhone, readNicknames, restoreNicknames, writeNicknames } from "./device";
import { AssistantEngine, Interrupted, type Memory, type Prompt, type Records, type Source, type Turn } from "./engine";
import type { Intent } from "./intents";
import { cancelListening, canListen, listen, ListeningError, type ListeningProblem } from "./listening";
import { languageOf, normalise } from "./parser";
import { serverRecords } from "./records";
import { repliesFor } from "./replies";
import { finishTiming, noteTiming, startTiming } from "./timings";

export type Phase = "idle" | "wake" | "authenticating" | "listening" | "processing" | "executing" | "speaking" | "confirming" | "error";

export const DEFAULT_SETTINGS: VoiceSettings = {
  speech_language: "mixed", reply_language: "auto", speaking_speed: 1, speaking_volume: 1, music_app: null, favourite_playlist: null,
  weather_place: null, backup_nicknames: false,
  online_recognition: false, history_enabled: true, history_days: 30,
};

/** A prompt on screen, waiting for a tap, typed words or speech. */
interface Pending {
  prompt: Prompt;
  settle: (answer: Turn | null) => void;
}

const typed = (text: string): Turn => ({ text, source: "typed", speaker: "not_checked" });

export function useAssistant(userId: string, audio: RefObject<HTMLAudioElement>) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState("");
  const [action, setAction] = useState<Intent | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [problem, setProblem] = useState<ListeningProblem | null>(null);
  const [speaker, setSpeaker] = useState<Turn["speaker"] | null>(null);
  const [muted, setMuted] = useState(false);

  const settings = useRef(DEFAULT_SETTINGS);
  const challenge = useRef(false);
  const pending = useRef<Pending | null>(null);
  const mutedRef = useRef(false);
  const heardAt = useRef(0);
  const memory = useRef<Memory>({ lastSaid: null });
  const records = useRef<Records | null>(null);
  /** Goes up at every start and stop, so a command that was interrupted can't
   * touch the screen, speak or act afterwards. */
  const run = useRef(0);

  const settingsReady = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    registerSpeechAudio(audio.current);
    // The last known settings at once; the server's when they arrive.
    const key = `wake_up_ram.voice_settings.${userId}`;
    const fromServer = voiceApi.getSettings().then((loaded) => {
      settings.current = loaded;
      void Preferences.set({ key, value: JSON.stringify(loaded) });
      if (loaded.backup_nicknames) void restoreNicknames(userId).catch(() => undefined);
    }, () => undefined);
    const fromPhone = Preferences.get({ key }).then(({ value }) => {
      if (!value) return Promise.race([fromServer, new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
      if (settings.current === DEFAULT_SETTINGS) settings.current = JSON.parse(value) as VoiceSettings;
    }).catch(() => undefined);
    settingsReady.current = Promise.all([
      fromPhone,
      isAndroid() ? HeyRam.status().then((status) => { challenge.current = status.challenge; }, () => undefined) : null,
    ]).then(() => undefined);
    return () => registerSpeechAudio(null);
  }, [audio, userId]);

  /** An engine for one run. Everything it can reach checks first that the
   * run is still the current one, and throws Interrupted if not. */
  const engineFor = useCallback((mine: number) => {
    const alive = () => { if (mine !== run.current) throw new Interrupted(); };

    async function speakNow(text: string, language: "en" | "te" | "mixed"): Promise<void> {
      alive();
      setReply(text);
      if (mutedRef.current) return;
      setPhase("speaking");
      const asked = performance.now();
      noteTiming({ thinking: asked - heardAt.current });
      const onStart = () => noteTiming({ voice: performance.now() - asked });
      await speak(text, language, undefined, { ...styleFor(settings.current, text), onStart }).catch(() => undefined);
      alive();
    }

    function answer(next: Prompt, source: Source): Promise<Turn | null> {
      alive();
      setPrompt(next);
      return new Promise<Turn | null>((resolve, reject) => {
        const settle = (turn: Turn | null) => {
          if (pending.current?.settle !== settle) return;
          pending.current = null;
          setPrompt(null);
          if (mine !== run.current) return reject(new Interrupted());
          if (turn) setHeard(turn.text);
          setPhase("processing");
          resolve(turn);
        };
        pending.current = { prompt: next, settle };
        setPhase("confirming");
        if (source === "typed" || !canListen()) return; // waits for a tap or typed words
        void listen({
          source, language: settings.current.speech_language, online: settings.current.online_recognition, waitSeconds: 10,
        }).then(
          (turn) => { if (turn) setSpeaker(turn.speaker); settle(turn); },
          (error: unknown) => { if (error instanceof ListeningError) setProblem(error.problem); }, // the buttons are still there
        );
      });
    }

    const phone = isAndroid()
      ? androidPhone(async (why) => {
          await speakNow(why, "en");
          return (await answer({ text: why, confirm: true }, "typed"))?.text === "yes";
        })
      : null;

    return new AssistantEngine({
      phone,
      records: (records.current ??= serverRecords()),
      preferences: () => ({
        replyLanguage: settings.current.reply_language,
        musicApp: settings.current.music_app,
        playlist: settings.current.favourite_playlist,
        weatherPlace: settings.current.weather_place,
        challenge: challenge.current,
      }),
      savePreference: async (change) => {
        settings.current = await voiceApi.updateSettings({
          ...(change.musicApp && { music_app: change.musicApp }),
          ...(change.playlist && { favourite_playlist: change.playlist }),
          ...(change.weatherPlace && { weather_place: change.weatherPlace }),
        });
      },
      nicknames: async (kind) =>
        Object.fromEntries(Object.entries((await readNicknames(userId))[kind]).map(([nickname, target]) =>
          [nickname, kind === "app" ? target.name : target.id || target.name])),
      saveNickname: async (kind, nickname, { id, name }) => {
        const all = await readNicknames(userId);
        all[kind][nickname] = { id, name };
        await writeNicknames(userId, all, settings.current.backup_nicknames);
      },
      speak: speakNow,
      answer,
      unlock: async (title) => {
        if (!isAndroid()) return { passed: true }; // a browser has no voice check to fail
        const { passed, reason } = await HeyRam.authenticate({ title });
        alive();
        return { passed, noScreenLock: reason === "no_screen_lock" };
      },
      now: () => new Date(),
      random: Math.random,
      show: (change) => {
        alive();
        if (change.phase) setPhase(change.phase);
        if (change.action) setAction(change.action as Intent);
      },
    }, memory.current);
  }, [userId]);

  /** Ends whatever is going on: speech, listening, a question. After "Hey
   * Ram" the phone is already recording the next command; that must go on. */
  const stop = useCallback((keepRecording: boolean) => {
    run.current += 1;
    stopSpeaking();
    if (!keepRecording) cancelListening();
    pending.current?.settle(null);
    setPrompt(null);
    setPhase("idle");
  }, []);
  const interrupt = useCallback(() => stop(false), [stop]);

  useEffect(() => interrupt, [interrupt]);

  /** Takes turns until the conversation is over. */
  const converse = useCallback(async (first: () => Promise<Turn | null>, afterWake = false) => {
    stop(afterWake);
    const mine = run.current;
    const current = () => mine === run.current;
    const engine = engineFor(mine);
    setProblem(null); setHeard(""); setReply(""); setAction(null); setSpeaker(null);
    let next = first;
    let quietEnd = false;
    try {
      await settingsReady.current;
      for (;;) {
        startTiming();
        const turn = await next();
        if (!current()) return;
        if (!turn) {
          if (!quietEnd) setReply(repliesFor(languageForSilence(settings.current)).didntCatch);
          break;
        }
        heardAt.current = performance.now();
        setHeard(turn.text);
        setSpeaker(turn.source === "typed" ? null : turn.speaker);
        const goesOn = await engine.handle(turn);
        finishTiming();
        if (!current()) return;
        if (!goesOn || turn.source === "typed" || !canListen()) break;
        quietEnd = true; // silence after a reply just ends the talk
        const { source } = turn;
        next = () => { setPhase("listening"); return listen(options(source)); };
      }
      setPhase("idle");
    } catch (error) {
      if (!current()) return;
      setPhase("error");
      setProblem(error instanceof ListeningError ? error.problem : "unavailable");
    }

    function options(source: Exclude<Source, "typed">) {
      return {
        source, language: settings.current.speech_language, online: settings.current.online_recognition, waitSeconds: 7,
        onWords: () => current() && setPhase("processing"),
      };
    }
  }, [engineFor, stop]);

  const start = useCallback(() => {
    void unlockSpeechAudio();
    return converse(() => {
      setPhase("listening");
      return listen({
        source: "tap", language: settings.current.speech_language, online: settings.current.online_recognition, waitSeconds: 7,
        onWords: () => setPhase("processing"),
      });
    });
  }, [converse]);

  /** After "Hey Ram": the command may already have been said with it. */
  const wake = useCallback(() => converse(async () => {
    const mine = run.current;
    const base = { source: "wake" as const, language: settings.current.speech_language, online: settings.current.online_recognition };
    setPhase("wake");
    const together = await listen({ ...base, waitSeconds: 0, afterWake: true, onWords: () => setPhase("authenticating") });
    if (mine !== run.current) return null;
    if (together && normalise(together.text)) return together;
    const language = languageForSilence(settings.current);
    const line = repliesFor(language).listening;
    setReply(line);
    if (!mutedRef.current) {
      const style = { ...styleFor(settings.current, line), keep: true };
      await speak(line, language, undefined, style).catch(() => undefined);
    }
    if (mine !== run.current) return null;
    setPhase("listening");
    return listen({ ...base, waitSeconds: 7, onWords: () => setPhase("processing") });
  }, true), [converse]);

  const type = useCallback((text: string) => {
    void unlockSpeechAudio();
    if (pending.current) {
      pending.current.settle(typed(text));
      cancelListening(); // the microphone was waiting for the same answer
    } else void converse(async () => typed(text));
  }, [converse]);

  const cancelPrompt = useCallback(() => {
    cancelListening();
    pending.current?.settle(null);
  }, []);

  const repeat = useCallback(() => {
    if (!reply) return;
    const style = styleFor(settings.current, reply);
    setPhase("speaking");
    const mine = ++run.current;
    void speak(reply, languageOf(reply), undefined, style).catch(() => undefined)
      .then(() => { if (mine === run.current) setPhase("idle"); });
  }, [reply]);

  const toggleMuted = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    if (mutedRef.current) stopSpeaking();
  }, []);

  return {
    phase, heard, reply, action, prompt, problem, speaker, muted,
    start, wake, type, interrupt, repeat, toggleMuted,
    choose: type, cancelPrompt,
  };
}

const languageForSilence = ({ reply_language: reply, speech_language: speech }: VoiceSettings) => (reply === "auto" ? (speech === "te" ? "te" : "en") : reply);

const styleFor = ({ speaking_speed: speed, speaking_volume: volume }: VoiceSettings, text: string) =>
  ({ speed, volume, patienceMs: 4500 + text.length * 40 });
