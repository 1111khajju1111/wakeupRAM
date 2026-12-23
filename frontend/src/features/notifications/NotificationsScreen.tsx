import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { notificationsApi } from "../../services/domainApi";
import { NotificationPermissionCard } from "./NotificationPermissionCard";
import type { NotificationItem, NotificationPreferences, NotificationType } from "../../types/domain";

type LoadState = "loading" | "loaded" | "error";

const NOTIFICATION_TYPES: NotificationType[] = [
  "scheduled",
  "contextual",
  "behavioral",
  "deadline",
  "habit_intervention",
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => hour);

/**
 * The backend decides which notifications exist and when they fire. This
 * screen lists them and edits the rules; services/nativeNotifications.ts
 * mirrors the same list into Android's tray.
 */
export function NotificationsScreen() {
  const { t, i18n } = useTranslation();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [isRefreshing, setIsRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [notificationsData, preferencesData] = await Promise.all([
        notificationsApi.list(),
        notificationsApi.getPreferences(),
      ]);
      setNotifications(notificationsData);
      setPreferences(preferencesData);
      setLoadState("loaded");
    } catch {
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRefresh() {
    setIsRefreshing(true);
    try {
      await notificationsApi.refresh();
      await load();
    } finally {
      setIsRefreshing(false);
    }
  }

  async function handleStatusChange(id: string, status: "dismissed" | "actioned") {
    await notificationsApi.updateStatus(id, status);
    await load();
  }

  async function handlePreferenceChange(patch: Partial<NotificationPreferences>) {
    const updated = await notificationsApi.updatePreferences(patch);
    setPreferences(updated);
  }

  async function handleToggleType(type: NotificationType, enabled: boolean) {
    if (!preferences) return;
    await handlePreferenceChange({ enabled_types: { ...preferences.enabled_types, [type]: enabled } });
  }

  return (
    <main className="notifications-screen">
      <h1>{t("nav.notifications")}</h1>

      {loadState === "loading" && <p className="empty-state">{t("common.loading")}</p>}

      {loadState === "error" && (
        <div className="empty-state empty-state--error">
          <p>{t("common.somethingWentWrong")}</p>
          <button type="button" onClick={() => { setLoadState("loading"); void load(); }}>
            {t("common.retry")}
          </button>
        </div>
      )}

      {loadState === "loaded" && preferences && (
        <>
          <NotificationPermissionCard />
          <button className="notifications-screen__refresh" type="button" disabled={isRefreshing} onClick={() => void handleRefresh()}>
            {isRefreshing ? t("common.loading") : t("notifications.refresh")}
          </button>

          <section className="notifications-screen__section" aria-label={t("notifications.feedTitle")}>
            <h2>{t("notifications.feedTitle")}</h2>
            {notifications.length === 0 ? (
              <p className="empty-state">{t("notifications.noNotificationsYet")}</p>
            ) : (
              <ul className="notifications-screen__list">
                {notifications.map((notification) => (
                  <li
                    key={notification.id}
                    className={`notifications-screen__item notifications-screen__item--${notification.status}`}
                  >
                    <div className="notifications-screen__item-header">
                      <span className="notifications-screen__type">{t(`notifications.type.${notification.type}`)}</span>
                      <strong>{notification.title}</strong>
                    </div>
                    <p>{notification.body}</p>
                    <small>
                      {new Date(notification.trigger_at).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" })}
                      {notification.status === "expired" && ` · ${t("notifications.expired")}`}
                    </small>
                    {notification.status !== "dismissed" && notification.status !== "expired" && (
                      <div className="notifications-screen__item-actions">
                        {notification.status !== "actioned" && (
                          <button type="button" onClick={() => void handleStatusChange(notification.id, "actioned")}>
                            {t("notifications.markActioned")}
                          </button>
                        )}
                        <button type="button" onClick={() => void handleStatusChange(notification.id, "dismissed")}>
                          {t("notifications.dismiss")}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="notifications-screen__section" aria-label={t("notifications.preferencesTitle")}>
            <h2>{t("notifications.preferencesTitle")}</h2>
            <div className="notifications-screen__preferences">
              <label>
                {t("notifications.maxPerDayLabel")}
                <input
                  type="number"
                  min="1"
                  max="50"
                  defaultValue={preferences.max_per_day}
                  onBlur={(event) => {
                    const value = Math.min(50, Math.max(1, Math.round(Number(event.target.value)) || 1));
                    event.target.value = String(value);
                    if (value !== preferences.max_per_day) void handlePreferenceChange({ max_per_day: value });
                  }}
                />
              </label>

              <label>
                {t("notifications.quietHoursStartLabel")}
                <select
                  value={preferences.quiet_hours_start_hour ?? ""}
                  onChange={(event) =>
                    void handlePreferenceChange({
                      quiet_hours_start_hour: event.target.value === "" ? null : Number(event.target.value),
                    })
                  }
                >
                  <option value="">{t("notifications.quietHoursOff")}</option>
                  {HOUR_OPTIONS.map((hour) => (
                    <option key={hour} value={hour}>
                      {hour}:00
                    </option>
                  ))}
                </select>
              </label>

              <label>
                {t("notifications.quietHoursEndLabel")}
                <select
                  value={preferences.quiet_hours_end_hour ?? ""}
                  onChange={(event) =>
                    void handlePreferenceChange({
                      quiet_hours_end_hour: event.target.value === "" ? null : Number(event.target.value),
                    })
                  }
                >
                  <option value="">{t("notifications.quietHoursOff")}</option>
                  {HOUR_OPTIONS.map((hour) => (
                    <option key={hour} value={hour}>
                      {hour}:00
                    </option>
                  ))}
                </select>
              </label>

              <fieldset>
                <legend>{t("notifications.typesLabel")}</legend>
                {NOTIFICATION_TYPES.map((type) => (
                  <label key={type}>
                    <input
                      type="checkbox"
                      checked={preferences.enabled_types[type] ?? true}
                      onChange={(event) => void handleToggleType(type, event.target.checked)}
                    />
                    {t(`notifications.type.${type}`)}
                  </label>
                ))}
              </fieldset>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
