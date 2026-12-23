import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Field } from "../../app/Field";
import { accountApi } from "../../services/domainApi";
import { AccountForm } from "./AccountForm";
import { useLinkToken } from "./useLinkToken";

/** The public deletion page Google Play links to. Works without the app and
 * without signing in. */
export function DeleteAccountScreen() {
  const { t } = useTranslation();
  const token = useLinkToken();
  const [email, setEmail] = useState("");
  const explanation = (
    <>
      <p>{t("account.deleteWhat")}</p>
      <p>{t("account.deleteKept")}</p>
    </>
  );

  if (token) {
    return (
      <AccountForm
        key="confirm"
        title={t("account.deleteConfirmTitle")}
        intro={explanation}
        submitLabel={t("account.deleteForever")}
        danger
        onSubmit={async () => {
          await accountApi.confirmDeletion(token);
          return t("account.deleted");
        }}
      />
    );
  }
  return (
    <AccountForm
      key="request"
      title={t("account.deleteTitle")}
      intro={
        <>
          <p>{t("account.deleteInApp")}</p>
          <p>{t("account.deleteByEmail")}</p>
          {explanation}
        </>
      }
      submitLabel={t("account.sendLink")}
      onSubmit={async () => {
        await accountApi.requestDeletion(email);
        return t("account.linkSent");
      }}
      footer={<Link to="/privacy" className="auth-screen__switch">{t("account.privacy")}</Link>}
    >
      <Field label={t("auth.emailLabel")} type="email" autoComplete="email" required value={email} onChange={setEmail} />
    </AccountForm>
  );
}
