import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Field } from "../../app/Field";
import { accountApi } from "../../services/domainApi";
import { AccountForm } from "./AccountForm";

export function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  return (
    <AccountForm
      title={t("account.forgotTitle")}
      intro={<p>{t("account.forgotIntro")}</p>}
      submitLabel={t("account.sendLink")}
      onSubmit={async () => {
        await accountApi.forgotPassword(email);
        return t("account.linkSent");
      }}
      footer={<Link to="/login" className="auth-screen__switch">{t("account.backToLogin")}</Link>}
    >
      <Field label={t("auth.emailLabel")} type="email" autoComplete="email" required value={email} onChange={setEmail} />
    </AccountForm>
  );
}
