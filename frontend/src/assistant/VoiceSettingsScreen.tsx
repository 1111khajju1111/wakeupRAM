import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ConfirmButton } from "../app/ConfirmButton";
import { voiceApi } from "../services/domainApi";
import { HeyRam, isAndroid, PhoneActions, type HeyRamStatus } from "../services/native";
import { useAuth } from "../store/AuthContext";
import type { VoiceCommand, VoiceSettings } from "../types/domain";
import { readNicknames, writeNicknames, type Nicknames } from "./device";
import type { NicknameKind } from "./engine";
import { timingSummary } from "./timings";
import { VoiceEnrolment } from "./VoiceEnrolment";
import "./assistant.css";

/** How Ram listens, whose voice he trusts, how he sounds, and what he keeps. */
export function VoiceSettingsScreen() {
  const { t } = useTranslation();
  return (
    <main className="panel-screen">
      <h1>{t("assistant.settingsTitle")}</h1>
      {isAndroid() ? <PhoneSections /> : <p className="panel-note">{t("assistant.androidOnly")}</p>}
      <AccountSections />
      <Link className="button-small" to="/assistant">{t("assistant.back")}</Link>
    </main>
  );
}

function Segmented<T extends string>({ label, options, value, name, onChange }: {
  label: string; options: readonly T[]; value: T; name: (option: T) => string; onChange: (option: T) => void;
}) {
  return (
    <>
      <h3>{label}</h3>
      <div className="segmented" role="group" aria-label={label}>
        {options.map((option) => (
          <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)}>{name(option)}</button>
        ))}
      </div>
    </>
  );
}

function PhoneSections() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const owner = user?.id ?? "";
  const [status, setStatus] = useState<HeyRamStatus | null>(null);
  const [calls, setCalls] = useState(false);
  const [aliases, setAliases] = useState<Nicknames>({ contact: {}, app: {} });
  const [backup, setBackup] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setStatus(await HeyRam.status());
    setCalls((await PhoneActions.checkPermissions()).calls === "granted");
    setAliases(await readNicknames(owner));
  }, [owner]);

  useEffect(() => {
    void refresh();
    voiceApi.getSettings().then((saved) => setBackup(saved.backup_nicknames), () => undefined);
    // Back from Android's settings, where the switches may have changed.
    const onReturn = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, [refresh]);

  if (!status) return <p className="empty-state" role="status">{t("common.loading")}</p>;
  if (!status.modelsInstalled) return <p className="field-error" role="alert">{t("assistant.noModels")}</p>;

  const configure = (change: Parameters<typeof HeyRam.configure>[0]) => void HeyRam.configure(change).then(refresh);

  async function toggleHandsFree() {
    setNotice(null);
    const enabled = !status?.handsFree;
    if (enabled) {
      // The notification with the Stop button needs the second permission.
      const { microphone } = await HeyRam.requestPermissions({ permissions: ["microphone", "notifications"] });
      if (microphone !== "granted") return setNotice(t("assistant.problem.permission_denied"));
    }
    await HeyRam.setHandsFree({ enabled }).catch(() => setNotice(t("assistant.handsFreeFailed")));
    await refresh();
  }

  return (
    <>
      <section>
        <h2>{t("assistant.handsFreeTitle")}</h2>
        <p className="panel-note">{t("assistant.handsFreeWhat")}</p>
        <label className="check">
          <input type="checkbox" checked={status.handsFree} onChange={() => void toggleHandsFree()} />
          <span>{t("assistant.handsFree")}</span>
        </label>
        {notice && <p className="field-error" role="alert">{notice}</p>}
        {status.handsFree && !status.listening && <p className="field-error" role="alert">{t("assistant.notListening")}</p>}
        {status.handsFree && (
          <ul className="panel-list">
            {!status.canOpenOverApps && (
              <li><p>{t("assistant.overlayWhy")}</p><button type="button" className="button-small" onClick={() => void PhoneActions.openSettings({ page: "overlay" })}>{t("assistant.open")}</button></li>
            )}
            {!status.batteryUnrestricted && (
              <li><p>{t("assistant.batteryWhy")}</p><button type="button" className="button-small" onClick={() => void PhoneActions.openSettings({ page: "battery_exemption" })}>{t("assistant.open")}</button></li>
            )}
          </ul>
        )}
        <Segmented label={t("assistant.sensitivityLabel")} options={["low", "normal", "high"] as const} value={status.sensitivity}
          name={(option) => t(`assistant.sensitivity.${option}`)} onChange={(sensitivity) => configure({ sensitivity })} />
      </section>

      <section>
        <h2>{t("assistant.voiceTitle")}</h2>
        <p className="panel-note">{t("assistant.voiceWhat")}</p>
        {enrolling ? (
          <VoiceEnrolment onClose={() => { setEnrolling(false); void refresh(); }} />
        ) : (
          <div className="button-row">
            <button type="button" className="button-small" onClick={() => setEnrolling(true)}>{t(status.enrolled ? "assistant.enrolAgain" : "assistant.enrol")}</button>
            {status.enrolled && <ConfirmButton label={t("assistant.deleteVoice")} onConfirm={() => HeyRam.deleteProfile().then(refresh)} />}
          </div>
        )}
        {status.enrolled && (
          <>
            <label className="check">
              <input type="checkbox" checked={status.verifyVoice} onChange={(event) => configure({ verifyVoice: event.target.checked })} />
              <span>{t("assistant.verifyVoice")}</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={status.challenge} disabled={!status.verifyVoice} onChange={(event) => configure({ challenge: event.target.checked })} />
              <span>{t("assistant.challenge")}</span>
            </label>
            <Segmented label={t("assistant.strictnessLabel")} options={["relaxed", "normal", "strict"] as const} value={status.strictness}
              name={(option) => t(`assistant.strictness.${option}`)} onChange={(strictness) => configure({ strictness })} />
            {status.recentFailures > 0 && <p className="panel-note">{t("assistant.failures", { count: status.recentFailures })}</p>}
          </>
        )}
      </section>

      <section>
        <h2>{t("assistant.peopleTitle")}</h2>
        <label className="check">
          <input type="checkbox" checked={calls} disabled={calls} onChange={() => void PhoneActions.requestPermissions({ permissions: ["calls"] }).then(refresh)} />
          <span>{t("assistant.directCalls")}</span>
        </label>
        <p className="panel-note">{t("assistant.aliasesWhat")}</p>
        {(["contact", "app"] as NicknameKind[]).map((kind) => Object.keys(aliases[kind]).length > 0 && (
          <ul className="panel-list" key={kind} aria-label={t(`assistant.nicknames.${kind}`)}>
            {Object.entries(aliases[kind]).map(([nickname, { name }]) => (
              <li key={nickname}>
                <p>{nickname}{name && ` → ${name}`}</p>
                <ConfirmButton label={t("common.delete")} onConfirm={async () => {
                  const rest = { ...aliases, [kind]: { ...aliases[kind] } };
                  delete rest[kind][nickname];
                  await writeNicknames(owner, rest, backup);
                  setAliases(rest);
                }} />
              </li>
            ))}
          </ul>
        ))}
        <label className="check">
          <input type="checkbox" checked={backup} onChange={(event) => {
            const on = event.target.checked;
            void voiceApi.updateSettings({ backup_nicknames: on }).then((saved) => {
              setBackup(saved.backup_nicknames);
              if (on) void writeNicknames(owner, aliases, true);
            });
          }} />
          <span>{t("assistant.backupNicknames")}</span>
        </label>
      </section>

      <Speed />
    </>
  );
}

/** Measured on this phone since the app was opened. */
function Speed() {
  const { t } = useTranslation();
  const steps = timingSummary();
  return (
    <section>
      <h2>{t("assistant.speedTitle")}</h2>
      {steps.length === 0 ? <p className="panel-note">{t("assistant.speedNone")}</p> : (
        <ul className="panel-list">
          {steps.map(({ step, median, slowest, count }) => (
            <li key={step}><p>{t(`assistant.step.${step}`)}</p><small className="mono">{t("assistant.speedValue", { median, slowest, count })}</small></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Saved with the account. */
function AccountSections() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<VoiceSettings | null>(null);
  const [history, setHistory] = useState<VoiceCommand[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    voiceApi.getSettings().then(setSettings, () => setFailed(true));
    voiceApi.history().then(setHistory, () => undefined);
  }, []);

  if (failed) return <p className="field-error" role="alert">{t("common.cantReach")}</p>;
  if (!settings) return <p className="empty-state" role="status">{t("common.loading")}</p>;
  const update = (change: Partial<VoiceSettings>) => void voiceApi.updateSettings(change).then(setSettings);

  return (
    <>
      <section>
        <h2>{t("assistant.hearingTitle")}</h2>
        <label className="check">
          <input type="checkbox" checked={settings.online_recognition} onChange={(event) => update({ online_recognition: event.target.checked })} />
          <span>{t("assistant.online")}</span>
        </label>
        <p className="panel-note">{t("assistant.onlineWhat")}</p>
        <Segmented label={t("assistant.speechLanguage")} options={["en", "te", "mixed"] as const} value={settings.speech_language}
          name={(option) => t(`call.language.${option}`)} onChange={(speech_language) => update({ speech_language })} />
      </section>

      <section>
        <h2>{t("assistant.speakingTitle")}</h2>
        <p className="panel-note">{t("assistant.speakingWhat")}</p>
        <Segmented label={t("assistant.replyLanguage")} options={["auto", "en", "te", "mixed"] as const} value={settings.reply_language}
          name={(option) => (option === "auto" ? t("assistant.sameAsMe") : t(`call.language.${option}`))} onChange={(reply_language) => update({ reply_language })} />
        <div className="panel-form">
          <label>
            {t("assistant.speed")}
            <input type="range" min={70} max={140} step={10} defaultValue={Math.round(settings.speaking_speed * 100)}
              onPointerUp={(event) => update({ speaking_speed: Number(event.currentTarget.value) / 100 })}
              onKeyUp={(event) => update({ speaking_speed: Number(event.currentTarget.value) / 100 })} />
          </label>
          <label>
            {t("assistant.volume")}
            <input type="range" min={10} max={100} step={10} defaultValue={Math.round(settings.speaking_volume * 100)}
              onPointerUp={(event) => update({ speaking_volume: Number(event.currentTarget.value) / 100 })}
              onKeyUp={(event) => update({ speaking_volume: Number(event.currentTarget.value) / 100 })} />
          </label>
          <label>
            {t("assistant.musicApp")}
            <input maxLength={60} defaultValue={settings.music_app ?? ""} placeholder={t("assistant.askMe")}
              onBlur={(event) => event.target.value.trim() !== (settings.music_app ?? "") && update({ music_app: event.target.value.trim() || null })} />
          </label>
          <label>
            {t("assistant.playlist")}
            <input maxLength={120} defaultValue={settings.favourite_playlist ?? ""} placeholder={t("assistant.askMe")}
              onBlur={(event) => event.target.value.trim() !== (settings.favourite_playlist ?? "") && update({ favourite_playlist: event.target.value.trim() || null })} />
          </label>
          <label>
            {t("assistant.city")}
            <input maxLength={120} defaultValue={settings.weather_place ?? ""} placeholder={t("assistant.askMe")}
              onBlur={(event) => event.target.value.trim() !== (settings.weather_place ?? "") && update({ weather_place: event.target.value.trim() || null })} />
          </label>
        </div>
      </section>

      <section>
        <h2>{t("assistant.historyTitle")}</h2>
        <p className="panel-note">{t("assistant.historyWhat", { days: settings.history_days })}</p>
        <label className="check">
          <input type="checkbox" checked={settings.history_enabled} onChange={(event) => {
            if (!event.target.checked) setHistory([]);
            update({ history_enabled: event.target.checked });
          }} />
          <span>{t("assistant.historyOn")}</span>
        </label>
        {history.length > 0 && (
          <>
            <ul className="panel-list">
              {history.slice(0, 20).map((entry) => (
                <li key={entry.id}>
                  <div>
                    <p>{t(`assistant.intent.${entry.intent}`)} · {t(`assistant.outcome.${entry.outcome}`)}</p>
                    <small>{new Date(entry.created_at).toLocaleString()} · {t(`assistant.historySpeaker.${entry.speaker}`)}</small>
                  </div>
                </li>
              ))}
            </ul>
            <div className="button-row">
              <ConfirmButton label={t("assistant.clearHistory")} onConfirm={() => voiceApi.clearHistory().then(() => setHistory([]))} />
            </div>
          </>
        )}
      </section>
    </>
  );
}
