import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HeyRam } from "../services/native";

/** Different sounds and lengths, in the languages the user will speak. The
 * first three also teach the phone how this person says "Hey Ram". */
const PHRASES = ["p1", "p2", "p3", "p4", "p5", "p6"] as const;
const WITH_WAKE_WORD = 3;

type Step = "consent" | "ready" | "recording" | "saving" | "done" | "failed";

export function VoiceEnrolment({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("consent");
  const [index, setIndex] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{ wakeHeard: number; wakeTotal: number } | null>(null);

  useEffect(() => () => void HeyRam.enrolCancel().catch(() => undefined), []);

  async function begin() {
    const { microphone } = await HeyRam.requestPermissions({ permissions: ["microphone"] });
    if (microphone !== "granted") return setProblem("permission_denied");
    try {
      await HeyRam.enrolBegin();
      setProblem(null);
      setStep("ready");
    } catch {
      setStep("failed");
    }
  }

  async function record() {
    setProblem(null);
    setStep("recording");
    try {
      const sample = await HeyRam.enrolSample({ wake: index < WITH_WAKE_WORD });
      if (!sample.accepted) {
        setProblem(sample.problem ?? "too_short");
        return setStep("ready");
      }
      if (index + 1 < PHRASES.length) {
        setIndex(index + 1);
        return setStep("ready");
      }
      setStep("saving");
      setResult(await HeyRam.enrolFinish());
      setStep("done");
    } catch {
      setStep("failed");
    }
  }

  return (
    <div className="enrol" aria-live="polite">
      {step === "consent" && (
        <>
          <p>{t("enrol.consent")}</p>
          <div className="button-row">
            <button type="button" className="button" onClick={() => void begin()}>{t("enrol.agree")}</button>
            <button type="button" className="button-small" onClick={onClose}>{t("common.cancel")}</button>
          </div>
        </>
      )}
      {(step === "ready" || step === "recording") && (
        <>
          <p className="panel-note">{t("enrol.progress", { number: index + 1, total: PHRASES.length })}</p>
          <p className="enrol__phrase">{t(`enrol.${PHRASES[index]}`)}</p>
          <button type="button" className="button" disabled={step === "recording"} onClick={() => void record()}>
            {t(step === "recording" ? "enrol.recording" : "enrol.record")}
          </button>
          <button type="button" className="button-small" onClick={onClose}>{t("common.cancel")}</button>
        </>
      )}
      {step === "saving" && <p role="status">{t("enrol.saving")}</p>}
      {step === "done" && result && (
        <>
          <p>{t("enrol.done")}</p>
          {result.wakeHeard < result.wakeTotal && <p className="panel-note">{t("enrol.wakeMissed", { heard: result.wakeHeard, total: result.wakeTotal })}</p>}
          <button type="button" className="button" onClick={onClose}>{t("enrol.finish")}</button>
        </>
      )}
      {step === "failed" && (
        <>
          <p>{t("enrol.failed")}</p>
          <button type="button" className="button" onClick={onClose}>{t("enrol.finish")}</button>
        </>
      )}
      {problem && <p className="field-error" role="alert">{t(`enrol.problem.${problem}`)}</p>}
    </div>
  );
}
