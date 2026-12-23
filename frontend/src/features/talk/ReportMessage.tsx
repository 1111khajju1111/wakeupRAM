import { useState } from "react";
import { useTranslation } from "react-i18next";
import { conversationsApi } from "../../services/domainApi";
import type { ReportReason } from "../../types/domain";

const REASONS: ReportReason[] = ["harmful", "inaccurate", "offensive", "privacy", "other"];

/** Flag an AI reply from where it appears, as Google Play's AI content policy expects. */
export function ReportMessage({ messageId }: { messageId: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"closed" | "open" | "sent" | "failed">("closed");

  async function send(reason: ReportReason) {
    try {
      await conversationsApi.reportMessage(messageId, reason);
      setState("sent");
    } catch {
      setState("failed");
    }
  }

  if (state === "sent") return <small className="report" role="status">{t("talk.reported")}</small>;
  if (state === "closed") {
    return <button type="button" className="report" onClick={() => setState("open")}>{t("talk.report")}</button>;
  }
  return (
    <div className="report-reasons" role="group" aria-label={t("talk.reportWhy")}>
      <small>{t(state === "failed" ? "common.notSaved" : "talk.reportWhy")}</small>
      {REASONS.map((reason) => (
        <button key={reason} type="button" className="button-small" onClick={() => void send(reason)}>
          {t(`talk.reasons.${reason}`)}
        </button>
      ))}
      <button type="button" className="button-small" onClick={() => setState("closed")}>{t("common.cancel")}</button>
    </div>
  );
}
