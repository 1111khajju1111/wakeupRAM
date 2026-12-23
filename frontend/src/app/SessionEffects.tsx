import { App as CapacitorApp } from "@capacitor/app";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { onWakeWord, setVoiceAccount } from "../assistant/device";
import { deviceTimezone } from "../services/dates";
import { userApi } from "../services/domainApi";
import { DATA_CHANGED, on } from "../services/events";
import { isAndroid } from "../services/native";
import { onNotificationTap, syncNotifications } from "../services/nativeNotifications";
import { connectWidgets, keepWidgetsFresh } from "../services/widgetSession";
import { useAuth } from "../store/AuthContext";
import { routeFromIntent } from "./routes";

/** Changes that add, move or remove reminders. */
const REMINDER_DATA = /^\/api\/v1\/(countdowns|habits|notifications\/(preferences|reminders)|users\/me\/profile)/;

// The intent that launched the app stays readable for its whole life; act on it once.
let launchUrlHandled = false;

/** Keeps the phone (widgets, reminders, deep links, timezone) in step with the
 * signed-in account. Draws nothing. */
export function SessionEffects() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const userId = user?.id;
  const timezone = user?.profile?.timezone;

  useEffect(() => {
    if (!isAndroid()) return;
    const open = (url: string | undefined) => {
      const route = url ? routeFromIntent(url) : null;
      if (route) navigate(route);
    };
    if (!launchUrlHandled) {
      launchUrlHandled = true;
      void CapacitorApp.getLaunchUrl().then((launch) => open(launch?.url));
    }
    const handle = CapacitorApp.addListener("appUrlOpen", ({ url }) => open(url));
    const stopTaps = onNotificationTap(navigate);
    return () => {
      void handle.then((listener) => listener.remove());
      stopTaps();
    };
  }, [navigate]);

  // "Hey Ram" works on every screen, for the account that is signed in.
  useEffect(() => {
    if (!userId) return;
    void setVoiceAccount(userId);
    return onWakeWord(() => navigate("/assistant?wake=1"));
  }, [userId, navigate]);

  // "Today", reminders and quiet hours on the server follow this zone.
  useEffect(() => {
    const current = deviceTimezone();
    if (!userId || !current || current === timezone) return;
    void userApi.updateProfile({ timezone: current }).then(setUser).catch(() => undefined);
  }, [userId, timezone, setUser]);

  useEffect(() => {
    if (!userId || !isAndroid()) return;
    const sync = () => void syncNotifications().catch(() => undefined);
    void connectWidgets(userId, { fresh: false }).catch(() => undefined);
    sync();
    const stopWidgets = keepWidgetsFresh();
    const stopData = on(DATA_CHANGED, (path) => {
      if (typeof path === "string" && REMINDER_DATA.test(path)) sync();
    });
    const resume = CapacitorApp.addListener("resume", () => {
      sync();
      void connectWidgets(userId, { fresh: false }).catch(() => undefined);
    });
    return () => {
      stopWidgets();
      stopData();
      void resume.then((listener) => listener.remove());
    };
  }, [userId]);

  return null;
}
