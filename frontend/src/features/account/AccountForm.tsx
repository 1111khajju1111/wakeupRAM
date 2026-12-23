import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, NetworkError } from "../../services/apiClient";

interface Props {
  title: string;
  intro?: ReactNode;
  submitLabel: string;
  /** Resolves when the server accepted it; the message then replaces the form. */
  onSubmit: () => Promise<string>;
  children?: ReactNode;
  footer?: ReactNode;
  danger?: boolean;
}

/** Shared frame for the signed-out account pages: one form, one outcome. */
export function AccountForm({ title, intro, submitLabel, onSubmit, children, footer, danger }: Props) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setState("busy");
    setMessage(null);
    try {
      setMessage(await onSubmit());
      setState("done");
    } catch (error) {
      setMessage(describe(error));
      setState("idle");
    }
  }

  function describe(error: unknown): string {
    if (error instanceof NetworkError) return t("common.offlineAction");
    if (error instanceof ApiError) {
      if (error.status === 400) return t("account.linkInvalid");
      if (error.status === 422) return t("account.checkInput");
      if (error.status === 429) return t("common.tooFast");
      if (error.status === 503) return t("account.emailNotSetUp");
    }
    return t("common.somethingWentWrong");
  }

  return (
    <main className="auth-screen">
      <h1 className="auth-screen__title">{title}</h1>
      {state === "done" ? (
        <p role="status">{message}</p>
      ) : (
        <>
          {intro}
          <form onSubmit={(event) => void submit(event)} className="auth-screen__form">
            {children}
            {message && <p role="alert" className="field-error">{message}</p>}
            <button type="submit" className={danger ? "button--danger" : undefined} disabled={state === "busy"}>
              {state === "busy" ? t("common.loading") : submitLabel}
            </button>
          </form>
        </>
      )}
      {footer}
    </main>
  );
}
