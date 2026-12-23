/**
 * Connects the signed-in account to the Android home-screen widgets.
 *
 * Widgets get their own limited credential, stored through
 * @capacitor/preferences under WIDGET_SESSION_KEY, where
 * android/.../widget/WidgetSession.kt reads it. The backend address travels
 * with it, so it lives in one place (VITE_API_BASE_URL) and not in Kotlin too.
 */
import { Preferences } from "@capacitor/preferences";
import { apiClient } from "./apiClient";
import { API_BASE_URL } from "./config";
import { DATA_CHANGED, on } from "./events";
import { isAndroid, WidgetBridge } from "./native";

export const WIDGET_SESSION_KEY = "wake_up_ram.widget_session";

/** Only these change something a widget shows. */
const WIDGET_DATA = /^\/api\/v1\/(tasks|habits|countdowns|health|widgets\/preferences|users\/me\/profile)/;

async function storedUserId(): Promise<string | null> {
  const { value } = await Preferences.get({ key: WIDGET_SESSION_KEY });
  try {
    return value ? (JSON.parse(value) as { userId: string }).userId : null;
  } catch {
    return null;
  }
}

/** `fresh`: a new sign-in, so any stored credential belongs to an old session. */
export async function connectWidgets(userId: string, { fresh }: { fresh: boolean }): Promise<void> {
  if (!isAndroid()) return;
  if (!fresh && (await storedUserId()) === userId) {
    await WidgetBridge.refresh();
    return;
  }
  const session = await apiClient.post<{ token: string; user_id: string }>("/api/v1/widgets/session");
  await Preferences.set({
    key: WIDGET_SESSION_KEY,
    value: JSON.stringify({ token: session.token, userId: session.user_id, apiBaseUrl: API_BASE_URL }),
  });
  await WidgetBridge.sessionChanged({ signedOut: false });
}

/** Removes the credential first, then everything the widgets have cached. */
export async function disconnectWidgets(): Promise<void> {
  if (!isAndroid()) return;
  await Preferences.remove({ key: WIDGET_SESSION_KEY });
  await WidgetBridge.sessionChanged({ signedOut: true });
}

/** Refreshes widgets after relevant changes made in the app. */
export function keepWidgetsFresh(): () => void {
  if (!isAndroid()) return () => {};
  return on(DATA_CHANGED, (path) => {
    if (typeof path === "string" && WIDGET_DATA.test(path)) void WidgetBridge.refresh();
  });
}
