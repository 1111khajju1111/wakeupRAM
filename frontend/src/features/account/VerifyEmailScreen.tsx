import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Field } from "../../app/Field";
import { accountApi } from "../../services/domainApi";
import { useAuth } from "../../store/AuthContext";
import { AccountForm } from "./AccountForm";
import { useLinkToken } from "./useLinkToken";

/** With a token: confirm. Without: ask for a new link. Confirming takes a tap
 * so mail scanners that open links can't use the token up. */
export function VerifyEmailScreen() {
  const { t } = useTranslation();
  const { user, refreshCurrentUser } = useAuth();
  const token = useLinkToken();
  const [email, setEmail] = useState(user?.email ?? "");
  const footer = <Link to="/" className="auth-screen__switch">{t("account.openApp")}</Link>;

  if (token) {
    return (
      <AccountForm
        key="confirm"
        title={t("account.verifyTitle")}
        submitLabel={t("account.verifyAction")}
        onSubmit={async () => {
          await accountApi.confirmVerification(token);
          if (user) await refreshCurrentUser();
          return t("account.verified");
        }}
        footer={footer}
      />
    );
  }
  return (
    <AccountForm
      key="request"
      title={t("account.verifyTitle")}
      intro={<p>{t("account.verifyIntro")}</p>}
      submitLabel={t("account.sendLink")}
      onSubmit={async () => {
        await accountApi.requestVerification(email);
        return t("account.linkSent");
      }}
      footer={footer}
    >
      <Field label={t("auth.emailLabel")} type="email" autoComplete="email" required value={email} onChange={setEmail} />
    </AccountForm>
  );
}
