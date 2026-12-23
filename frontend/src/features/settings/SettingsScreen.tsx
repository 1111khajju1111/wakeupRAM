import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Field } from "../../app/Field";
import { userApi } from "../../services/domainApi";
import { isAndroid } from "../../services/native";
import { useAuth } from "../../store/AuthContext";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeMode } from "../../theme/tokens";
import { NotificationPermissionCard } from "../notifications/NotificationPermissionCard";
import { ChangePassword, DeleteAccount } from "./AccountSections";
import { RecordingsSection } from "./RecordingsSection";
import { WidgetSettings } from "./WidgetSettings";

const THEMES: ThemeMode[] = ["system", "light", "dark"];

export function SettingsScreen() {
  const { t } = useTranslation();
  const { user, setUser, logout, logoutEverywhere } = useAuth();
  const { mode, setMode } = useTheme();
  const [name, setName] = useState(user?.profile?.display_name ?? "");
  const [savedName, setSavedName] = useState(false);
  if (!user) return null;

  return (
    <main className="panel-screen">
      <h1>{t("nav.settings")}</h1>

      <section>
        <h2>{t("settings.you")}</h2>
        <p className="panel-note">
          {user.email} · {t(user.is_verified ? "settings.verified" : "settings.notVerified")}{" "}
          {!user.is_verified && <Link to="/verify-email">{t("settings.verifyNow")}</Link>}
        </p>
        <form
          className="panel-form"
          onSubmit={(event) => {
            event.preventDefault();
            void userApi.updateProfile({ display_name: name.trim() || null }).then((updated) => {
              setUser(updated);
              setSavedName(true);
            });
          }}
        >
          <Field
            label={t("settings.name")}
            maxLength={120}
            value={name}
            onChange={(value) => { setName(value); setSavedName(false); }}
          />
          <button type="submit">{savedName ? t("settings.saved") : t("common.save")}</button>
        </form>
        <h3>{t("settings.language")}</h3>
        <div className="segmented" role="group" aria-label={t("settings.language")}>
          {(["en", "te"] as const).map((code) => (
            <button
              key={code}
              type="button"
              aria-pressed={user.profile?.preferred_language === code}
              onClick={() => void userApi.updateProfile({ preferred_language: code }).then(setUser)}
            >
              {code === "en" ? "English" : "తెలుగు"}
            </button>
          ))}
        </div>
        <h3>{t("settings.theme")}</h3>
        <div className="segmented" role="group" aria-label={t("settings.theme")}>
          {THEMES.map((option) => (
            <button key={option} type="button" aria-pressed={mode === option} onClick={() => setMode(option)}>
              {t(`settings.themes.${option}`)}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2>{t("assistant.settingsTitle")}</h2>
        <p className="panel-note">{t("assistant.settingsIntro")}</p>
        <Link className="button-small" to="/assistant/settings">{t("assistant.openSettings")}</Link>
      </section>

      <NotificationPermissionCard />
      <WidgetSettings />
      {isAndroid() && <RecordingsSection owner={user.id} />}

      <section>
        <h2>{t("nav.memory")}</h2>
        <p className="panel-note">{t("memory.intro")}</p>
        <Link className="button-small" to="/memory">{t("settings.openMemory")}</Link>
      </section>

      <section>
        <h2>{t("settings.security")}</h2>
        <ChangePassword />
        <div className="button-row">
          <button type="button" className="button-small" onClick={() => void logout()}>{t("settings.signOut")}</button>
          <button type="button" className="button-small" onClick={() => void logoutEverywhere()}>
            {t("settings.signOutEverywhere")}
          </button>
        </div>
      </section>

      <DeleteAccount />
      <p className="panel-note">
        <Link to="/privacy">{t("account.privacy")}</Link> · <Link to="/terms">{t("account.terms")}</Link>
      </p>
    </main>
  );
}
