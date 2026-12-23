import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { widgetsApi } from "../../services/domainApi";
import { isAndroid, WidgetBridge, type WidgetKind } from "../../services/native";
import type { WidgetPreferences } from "../../types/domain";

const KINDS: WidgetKind[] = ["mission", "countdown", "habits", "health", "insight"];
const TOGGLES = ["show_water", "show_workout", "show_sleep", "show_insight", "show_sensitive_insight"] as const;
const GOALS = [
  ["water_goal_ml", 250, 10000],
  ["workout_goal_minutes", 1, 600],
  ["sleep_goal_minutes", 60, 960],
] as const;

/** Daily targets plus what may appear on the home screen, where anyone who
 * picks up the phone can read it. */
export function WidgetSettings() {
  const { t } = useTranslation();
  const [preferences, setPreferences] = useState<WidgetPreferences | null>(null);
  const [failed, setFailed] = useState(false);
  const [canPin, setCanPin] = useState(false);

  useEffect(() => {
    widgetsApi.getPreferences().then(setPreferences, () => setFailed(true));
    if (isAndroid()) void WidgetBridge.status().then((status) => setCanPin(status.canPin));
  }, []);

  const update = (change: Partial<WidgetPreferences>) =>
    void widgetsApi.updatePreferences(change).then(setPreferences);

  function saveGoal(key: (typeof GOALS)[number][0], raw: string, min: number, max: number) {
    const value = raw === "" ? null : Math.min(max, Math.max(min, Math.round(Number(raw))));
    if (preferences && value !== preferences[key]) update({ [key]: value });
  }

  return (
    <section>
      <h2>{t("widgets.title")}</h2>
      <p className="panel-note">{t("widgets.intro")}</p>
      {failed && <p className="field-error">{t("common.somethingWentWrong")}</p>}
      {preferences && (
        <div className="panel-form">
          {TOGGLES.map((key) => (
            <label key={key} className="check">
              <input
                type="checkbox"
                checked={preferences[key]}
                disabled={key === "show_sensitive_insight" && !preferences.show_insight}
                onChange={(event) => update({ [key]: event.target.checked })}
              />
              <span>{t(`widgets.${key}`)}</span>
            </label>
          ))}
          {GOALS.map(([key, min, max]) => (
            <label key={key}>
              {t(`widgets.${key}`)}
              <input
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                placeholder={t("widgets.noGoal")}
                defaultValue={preferences[key] ?? ""}
                onBlur={(event) => saveGoal(key, event.target.value, min, max)}
              />
            </label>
          ))}
        </div>
      )}
      {isAndroid() && (
        <>
          <h3>{t("widgets.add")}</h3>
          {canPin ? (
            <div className="button-row">
              {KINDS.map((kind) => (
                <button key={kind} type="button" className="button-small" onClick={() => void WidgetBridge.pin({ kind })}>
                  {t(`widgets.kind.${kind}`)}
                </button>
              ))}
            </div>
          ) : (
            <p className="panel-note">{t("widgets.addManually")}</p>
          )}
        </>
      )}
    </section>
  );
}
