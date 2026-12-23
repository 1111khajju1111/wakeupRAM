import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { OmMark } from "../app/OmMark";
import { HeyRam, isAndroid, PhoneActions } from "../services/native";
import { useAuth } from "../store/AuthContext";
import { canListen } from "./listening";
import { useAssistant, type Phase } from "./useAssistant";
import "./assistant.css";

const BARS = 25;

/** Bars that follow the microphone while listening. Otherwise CSS moves them. */
function Waveform({ phase }: { phase: Phase }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isAndroid() || (phase !== "listening" && phase !== "confirming" && phase !== "wake")) return;
    const bars = [...(box.current?.children ?? [])] as HTMLElement[];
    const levels = Array<number>(BARS).fill(0);
    const listener = HeyRam.addListener("level", ({ value }) => {
      levels.pop();
      levels.unshift(value);
      const middle = (BARS - 1) / 2;
      bars.forEach((bar, i) => { bar.style.transform = `scaleY(${0.08 + 0.92 * levels[Math.abs(i - middle)]})`; });
    });
    return () => {
      void listener.then((handle) => handle.remove());
      bars.forEach((bar) => { bar.style.transform = ""; });
    };
  }, [phase]);
  return (
    <div className="wave" ref={box} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => <span key={i} style={{ animationDelay: `${(i * 137) % 900}ms` }} />)}
    </div>
  );
}

export function AssistantScreen() {
  const { user, lastUser } = useAuth();
  const account = user ?? lastUser;
  return account ? <Assistant userId={account.id} /> : null;
}

function Assistant({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const audio = useRef<HTMLAudioElement>(null);
  const ram = useAssistant(userId, audio);
  const { wake } = ram;
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [draft, setDraft] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [needsMicrophone, setNeedsMicrophone] = useState(false);

  // Each "Hey Ram" arrives as a fresh visit to ?wake=1, also while already here.
  const woken = params.get("wake") === "1" ? location.key : null;
  useEffect(() => {
    if (woken) void wake();
  }, [woken, wake]);

  // From the "paused" notification: the app is on screen now, so Android
  // allows the microphone service to start.
  const resuming = params.get("resume") === "1";
  useEffect(() => {
    if (resuming && isAndroid()) void HeyRam.setHandsFree({ enabled: true }).catch(() => navigate("/assistant/settings", { replace: true }));
  }, [resuming, navigate]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const busy = ram.phase !== "idle" && ram.phase !== "error";

  async function press() {
    if (busy) return ram.interrupt();
    if (isAndroid() && (await HeyRam.checkPermissions()).microphone !== "granted") return setNeedsMicrophone(true);
    void ram.start();
  }

  async function allowMicrophone() {
    const { microphone } = await HeyRam.requestPermissions({ permissions: ["microphone"] });
    setNeedsMicrophone(false);
    if (microphone === "granted") void ram.start();
    else await PhoneActions.openSettings({ page: "app" });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    ram.type(draft.trim());
    setDraft("");
  }

  const status = !online && ram.phase === "idle" ? "offline" : ram.phase;

  return (
    <main className={`assistant assistant--${ram.phase}`}>
      <audio ref={audio} aria-hidden="true" />
      <div className="assistant__top">
        <p className="assistant__identity">
          {ram.speaker && t(`assistant.speaker.${ram.speaker}`)}
        </p>
        <Link to="/assistant/settings" className="button-small">{t("assistant.openSettings")}</Link>
      </div>

      <button
        type="button"
        className="orb"
        onClick={() => void press()}
        disabled={!busy && !canListen()}
        aria-label={t(busy ? "assistant.stop" : "assistant.talk")}
      >
        <span className="orb__ring" aria-hidden="true" />
        <OmMark size={84} />
      </button>
      <Waveform phase={ram.phase} />
      <p className="assistant__status" role="status">{t(`assistant.phase.${status}`)}</p>

      <div className="assistant__words">
        {ram.heard && <p className="assistant__heard">“{ram.heard}”</p>}
        {ram.action && ram.action !== "GENERAL_CONVERSATION" && ram.action !== "UNKNOWN" && (
          <p className="assistant__action">{t(`assistant.intent.${ram.action}`)}</p>
        )}
        {ram.reply && <p className="assistant__reply" aria-live="polite">{ram.reply}</p>}
        {!ram.heard && !ram.reply && !ram.problem && !needsMicrophone && <p className="panel-note">{t("assistant.examples")}</p>}
      </div>

      {needsMicrophone && (
        <section className="assistant__prompt">
          <p>{t("assistant.microphoneWhy")}</p>
          <div className="button-row">
            <button type="button" className="button" onClick={() => void allowMicrophone()}>{t("assistant.continue")}</button>
            <button type="button" className="button-small" onClick={() => setNeedsMicrophone(false)}>{t("assistant.typeInstead")}</button>
          </div>
        </section>
      )}

      {ram.prompt && (
        <div className="assistant__prompt button-row">
          {ram.prompt.confirm && <button type="button" className="button" onClick={() => ram.choose("yes")}>{t("assistant.yes")}</button>}
          {ram.prompt.choices?.map((choice) => (
            <button key={choice} type="button" className="button" onClick={() => ram.choose(choice)}>{choice}</button>
          ))}
          <button type="button" className="button-small" onClick={ram.cancelPrompt}>{t("common.cancel")}</button>
        </div>
      )}

      {ram.problem && <p className="field-error" role="alert">{t(`assistant.problem.${ram.problem}`)}</p>}

      <form className="assistant__type" onSubmit={submit}>
        <input value={draft} maxLength={1000} onChange={(event) => setDraft(event.target.value)} placeholder={t("assistant.typeHere")} aria-label={t("assistant.typeHere")} />
        <button type="submit" disabled={!draft.trim()}>{t("talk.send")}</button>
      </form>
      <div className="button-row assistant__tools">
        <button type="button" className="button-small" onClick={ram.repeat} disabled={!ram.reply || busy}>{t("assistant.repeat")}</button>
        <button type="button" className="button-small" aria-pressed={ram.muted} onClick={ram.toggleMuted}>
          {t(ram.muted ? "assistant.voiceOff" : "assistant.voiceOn")}
        </button>
        <Link to="/call" className="button-small">{t("assistant.longTalk")}</Link>
      </div>
    </main>
  );
}
