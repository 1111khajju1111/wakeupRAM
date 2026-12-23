import { App as CapacitorApp } from "@capacitor/app";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { isAndroid } from "../../services/native";
import {
  notificationPermission,
  requestNotificationPermission,
  type NotificationPermission,
} from "../../services/nativeNotifications";
import { openAppSettings } from "../../services/speech";

/** Shown on Android until reminders are allowed. */
export function NotificationPermissionCard() {
  const { t } = useTranslation();
  const [permission, setPermission] = useState<NotificationPermission>("unsupported");

  useEffect(() => {
    if (!isAndroid()) return;
    const check = () => void notificationPermission().then(setPermission);
    check();
    // The user may come back from Android Settings having changed it.
    const handle = CapacitorApp.addListener("resume", check);
    return () => void handle.then((listener) => listener.remove());
  }, []);

  if (permission === "unsupported" || permission === "granted") return null;
  return (
    <section className="callout">
      <strong>{t("welcome.notifications.title")}</strong>
      <p>{t(permission === "denied" ? "notifications.blocked" : "welcome.notifications.text")}</p>
      <button
        type="button"
        className="button-small"
        onClick={() =>
          void (permission === "denied" ? openAppSettings() : requestNotificationPermission().then(setPermission))
        }
      >
        {t(permission === "denied" ? "call.openSettings" : "notifications.turnOn")}
      </button>
    </section>
  );
}
