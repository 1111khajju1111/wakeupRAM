/**
 * Mirrors the backend's notifications into Android's tray.
 *
 * The backend alone decides what exists and when it fires (quiet hours, daily
 * cap, de-duplication). This module makes the phone match that list:
 *  - due later  -> handed to Android's alarm scheduler, so it fires with the
 *                  app closed or offline; the plugin restores it after reboot;
 *  - already due -> shown now, and reported as delivered so it shows once;
 *  - anything scheduled here that the backend no longer lists (countdown
 *    deleted, moved or paused, other account) -> cancelled.
 */
import {
  LocalNotifications,
  type ActionPerformed,
  type LocalNotificationSchema,
} from "@capacitor/local-notifications";
import type { NotificationItem } from "../types/domain";
import { notificationsApi } from "./domainApi";
import { isAndroid } from "./native";

export type NotificationPermission = "granted" | "denied" | "prompt" | "unsupported";

const CHANNEL_ID = "reminders";
/** Android caps pending alarms per app at 500. */
const MAX_SCHEDULED = 100;

export async function notificationPermission(): Promise<NotificationPermission> {
  if (!isAndroid()) return "unsupported";
  const { display } = await LocalNotifications.checkPermissions();
  return display === "granted" || display === "denied" ? display : "prompt";
}

/** Call from a user action that explains why. */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (!isAndroid()) return "unsupported";
  const { display } = await LocalNotifications.requestPermissions();
  if (display !== "granted") return "denied";
  await syncNotifications();
  return "granted";
}

/** Android wants a 32-bit int. Derived from the backend id, so the same
 * notification always replaces itself instead of appearing twice. */
export function nativeId(backendId: string): number {
  let hash = 0;
  for (let i = 0; i < backendId.length; i += 1) hash = (hash * 31 + backendId.charCodeAt(i)) | 0;
  return hash & 0x7fffffff || 1;
}

export function routeFor(sourceType: string | null, sourceId: string | null): string {
  if (sourceType === "countdown") return sourceId ? `/countdowns?focus=${sourceId}` : "/countdowns";
  if (sourceType === "habit") return "/habits";
  if (sourceType === "smoking_pattern") return "/smoking";
  return "/notifications";
}

let running: Promise<void> | null = null;
let again = false;

/** Safe to call often: overlapping calls collapse into one follow-up run. */
export function syncNotifications(): Promise<void> {
  if (!isAndroid()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

async function syncOnce(): Promise<void> {
  if ((await notificationPermission()) !== "granted") return;
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: "Reminders",
    description: "Countdowns, habits and patterns",
    importance: 4,
  });

  await notificationsApi.refresh();
  const pending = await notificationsApi.list("pending");
  const now = Date.now();
  const due = pending.filter((item) => Date.parse(item.trigger_at) <= now);
  const upcoming = pending
    .filter((item) => Date.parse(item.trigger_at) > now)
    .sort((a, b) => Date.parse(a.trigger_at) - Date.parse(b.trigger_at))
    .slice(0, MAX_SCHEDULED);

  const wanted = new Set(upcoming.map((item) => nativeId(item.id)));
  const { notifications: scheduled } = await LocalNotifications.getPending();
  const obsolete = scheduled.filter((item) => !wanted.has(item.id));
  if (obsolete.length) {
    await LocalNotifications.cancel({ notifications: obsolete.map(({ id }) => ({ id })) });
  }

  const all = [...due, ...upcoming];
  if (all.length) await LocalNotifications.schedule({ notifications: all.map((item) => toNative(item, now)) });
  await Promise.allSettled(due.map((item) => notificationsApi.updateStatus(item.id, "delivered")));
}

function toNative(item: NotificationItem, now: number): LocalNotificationSchema {
  const at = Date.parse(item.trigger_at);
  return {
    id: nativeId(item.id),
    title: item.title,
    body: item.body,
    channelId: CHANNEL_ID,
    // No `schedule` means show immediately.
    ...(at > now ? { schedule: { at: new Date(at), allowWhileIdle: true } } : {}),
    extra: { notificationId: item.id, route: routeFor(item.source_type, item.source_id) },
  };
}

/** On sign-out: nothing of this account may fire or stay visible. */
export async function clearNativeNotifications(): Promise<void> {
  if (!isAndroid()) return;
  const { notifications } = await LocalNotifications.getPending();
  if (notifications.length) {
    await LocalNotifications.cancel({ notifications: notifications.map(({ id }) => ({ id })) });
  }
  await LocalNotifications.removeAllDeliveredNotifications();
}

/** Runs `navigate` when the user taps a notification. Returns a cleanup. */
export function onNotificationTap(navigate: (route: string) => void): () => void {
  if (!isAndroid()) return () => {};
  const handle = LocalNotifications.addListener("localNotificationActionPerformed", (event: ActionPerformed) => {
    if (event.actionId !== "tap") return;
    const extra = event.notification.extra as { notificationId?: string; route?: string } | undefined;
    if (extra?.notificationId) void notificationsApi.updateStatus(extra.notificationId, "actioned").catch(() => {});
    navigate(extra?.route ?? "/notifications");
  });
  return () => void handle.then((listener) => listener.remove());
}
