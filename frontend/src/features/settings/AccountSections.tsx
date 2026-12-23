import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "../../app/Field";
import { ApiError } from "../../services/apiClient";
import { userApi } from "../../services/domainApi";
import { useAuth } from "../../store/AuthContext";

export function ChangePassword() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setResult(null);
    try {
      await userApi.changePassword(current, next);
      setCurrent("");
      setNext("");
      setResult({ ok: true, text: t("settings.passwordChanged") });
    } catch (error) {
      const wrong = error instanceof ApiError && error.status === 403;
      setResult({ ok: false, text: t(wrong ? "settings.wrongPassword" : "common.notSaved") });
    }
  }

  return (
    <form className="panel-form" onSubmit={(event) => void submit(event)}>
      <Field label={t("settings.currentPassword")} type="password" autoComplete="current-password" required value={current} onChange={setCurrent} />
      <Field label={t("account.newPassword")} hint={t("account.passwordHint")} type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={next} onChange={setNext} />
      {result && <p role={result.ok ? "status" : "alert"} className={result.ok ? "panel-note" : "field-error"}>{result.text}</p>}
      <button type="submit">{t("settings.changePassword")}</button>
    </form>
  );
}

export function DeleteAccount() {
  const { t } = useTranslation();
  const { deleteAccount } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setIsBusy(true);
    setError(null);
    try {
      await deleteAccount(password); // signs out, which unmounts this screen
    } catch (caught) {
      const wrong = caught instanceof ApiError && caught.status === 403;
      setError(t(wrong ? "settings.wrongPassword" : "common.notSaved"));
      setIsBusy(false);
    }
  }

  return (
    <section>
      <h2>{t("account.deleteTitle")}</h2>
      <p className="panel-note">{t("account.deleteWhat")}</p>
      {!isOpen ? (
        <button type="button" className="button-small button-small--danger" onClick={() => setIsOpen(true)}>
          {t("account.deleteTitle")}
        </button>
      ) : (
        <form className="panel-form" onSubmit={(event) => void submit(event)}>
          <p>{t("account.deleteKept")}</p>
          <Field label={t("auth.passwordLabel")} type="password" autoComplete="current-password" required value={password} onChange={setPassword} />
          {error && <p role="alert" className="field-error">{error}</p>}
          <button type="submit" className="button--danger" disabled={isBusy || !password}>
            {isBusy ? t("common.loading") : t("account.deleteForever")}
          </button>
          <button type="button" className="button-small" onClick={() => setIsOpen(false)}>{t("common.cancel")}</button>
        </form>
      )}
    </section>
  );
}
