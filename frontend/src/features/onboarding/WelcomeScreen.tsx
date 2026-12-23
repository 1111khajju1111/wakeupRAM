import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { Field } from "../../app/Field";
import { OmMark } from "../../app/OmMark";
import { returnPath } from "../../app/routes";
import { userApi } from "../../services/domainApi";
import { isAndroid } from "../../services/native";
import { useAuth } from "../../store/AuthContext";

const PERMISSIONS = ["microphone", "notifications", "recording", "widgets"] as const;

/** First run. Explains each permission and asks for none: Android's prompts
 * come when the user first uses the feature. */
export function WelcomeScreen() {
  const { t, i18n } = useTranslation();
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [name, setName] = useState(user?.profile?.display_name ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const language = i18n.language === "te" ? "te" : "en";

  async function finish() {
    setIsSaving(true);
    setFailed(false);
    try {
      setUser(
        await userApi.updateProfile({
          display_name: name.trim() || null,
          preferred_language: language,
          onboarding_completed: true,
        }),
      );
      navigate(returnPath(location.state), { replace: true });
    } catch {
      setFailed(true);
      setIsSaving(false);
    }
  }

  return (
    <main className="panel-screen welcome">
      <OmMark size={56} />
      <h1>{t("welcome.title")}</h1>
      <p>{t("welcome.intro")}</p>

      <div className="segmented" role="group" aria-label={t("settings.language")}>
        {(["en", "te"] as const).map((code) => (
          <button key={code} type="button" aria-pressed={language === code} onClick={() => void i18n.changeLanguage(code)}>
            {code === "en" ? "English" : "తెలుగు"}
          </button>
        ))}
      </div>
      <Field label={t("settings.name")} autoComplete="given-name" maxLength={120} value={name} onChange={setName} />

      <h2>{t("welcome.permissionsTitle")}</h2>
      <p className="panel-note">{t("welcome.permissionsNote")}</p>
      <ul className="panel-list">
        {PERMISSIONS.filter((key) => isAndroid() || key !== "widgets").map((key) => (
          <li key={key}>
            <div>
              <strong>{t(`welcome.${key}.title`)}</strong>
              <p>{t(`welcome.${key}.text`)}</p>
            </div>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="field-error">{t("common.notSaved")}</p>}
      <button type="button" className="button" disabled={isSaving} onClick={() => void finish()}>
        {isSaving ? t("common.loading") : t("welcome.start")}
      </button>
    </main>
  );
}
