import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, NetworkError } from "../services/apiClient";

/** Last line of defence: an action whose own code didn't handle a failed
 * request still tells the user, instead of failing silently. */
export function RequestErrorToast() {
  const { t } = useTranslation();
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const listener = (event: PromiseRejectionEvent) => {
      if (event.reason instanceof NetworkError) setMessage(t("common.offlineAction"));
      else if (event.reason instanceof ApiError && event.reason.status === 429) setMessage(t("common.tooFast"));
      else if (event.reason instanceof ApiError) setMessage(t("common.notSaved"));
      else return;
      event.preventDefault();
    };
    window.addEventListener("unhandledrejection", listener);
    return () => window.removeEventListener("unhandledrejection", listener);
  }, [t]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  return <div className="toast" role="alert" hidden={!message}>{message}</div>;
}
