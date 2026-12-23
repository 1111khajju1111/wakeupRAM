import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Field } from "../../app/Field";
import { accountApi } from "../../services/domainApi";
import { AccountForm } from "./AccountForm";
import { useLinkToken } from "./useLinkToken";

export function ResetPasswordScreen() {
  const { t } = useTranslation();
  const token = useLinkToken();
  const [password, setPassword] = useState("");
  const footer = <Link to="/login" className="auth-screen__switch">{t("account.backToLogin")}</Link>;

  if (!token) {
    return (
      <main className="auth-screen">
        <h1 className="auth-screen__title">{t("account.resetTitle")}</h1>
        <p>{t("account.linkInvalid")}</p>
        <Link to="/forgot-password" className="auth-screen__switch">{t("account.forgotTitle")}</Link>
      </main>
    );
  }
  return (
    <AccountForm
      title={t("account.resetTitle")}
      submitLabel={t("account.setPassword")}
      onSubmit={async () => {
        await accountApi.resetPassword(token, password);
        return t("account.passwordChanged");
      }}
      footer={footer}
    >
      <Field
        label={t("account.newPassword")}
        hint={t("account.passwordHint")}
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        maxLength={128}
        value={password}
        onChange={setPassword}
      />
    </AccountForm>
  );
}
