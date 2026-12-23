/** The fixed list of things Ram can do, what each needs, and how careful he
 * has to be. Mirrors backend/app/ai/intents.py. */
export const INTENTS = [
  "APP_LAUNCH", "MUSIC_PLAY", "MUSIC_PAUSE", "MUSIC_RESUME", "MUSIC_NEXT", "MUSIC_PREVIOUS", "MUSIC_STATUS", "VOLUME_SET",
  "MESSAGE_CREATE", "MESSAGE_SEND", "CONTACT_LOOKUP", "CALL_INITIATE", "TIME_QUERY", "DATE_QUERY", "DAY_QUERY",
  "WEATHER_QUERY", "ALARM_CREATE", "TIMER_CREATE", "COUNTDOWN_LOOKUP", "TASK_LOOKUP", "TASK_CREATE", "REMINDER_CREATE", "TASK_COMPLETE",
  "HABIT_LOOKUP", "HABIT_COMPLETE", "HEALTH_LOOKUP", "FINANCE_LOOKUP", "EXPENSE_CREATE", "NAVIGATION", "CAMERA_OPEN",
  "SETTINGS_OPEN", "GENERAL_CONVERSATION", "UNKNOWN",
] as const;
export type Intent = (typeof INTENTS)[number];

export const SETTINGS_PAGES = ["wifi", "bluetooth", "notifications", "sound", "battery", "display"] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

export interface Entities {
  app?: string;
  query?: string;
  contact?: string;
  message?: string;
  title?: string;
  place?: string;
  setting?: SettingsPage;
  direction?: "up" | "down" | "mute";
  category?: string;
  hour?: number;
  minute?: number;
  seconds?: number;
  percent?: number;
  day_offset?: number;
  amount?: number;
}

export interface Command {
  intent: Intent;
  entities: Entities;
}

export type Risk = "LOW" | "MEDIUM" | "HIGH";

const HIGH: Intent[] = ["MESSAGE_CREATE", "MESSAGE_SEND", "CALL_INITIATE"];
const MEDIUM: Intent[] = ["TASK_CREATE", "REMINDER_CREATE", "TASK_COMPLETE", "HABIT_COMPLETE", "EXPENSE_CREATE", "NAVIGATION"];
export const riskOf = (intent: Intent): Risk => (HIGH.includes(intent) ? "HIGH" : MEDIUM.includes(intent) ? "MEDIUM" : "LOW");

/** Reveals nothing about the user, so anyone near the phone may ask. */
const PUBLIC: Intent[] = [
  "APP_LAUNCH", "MUSIC_PLAY", "MUSIC_PAUSE", "MUSIC_RESUME", "MUSIC_NEXT", "MUSIC_PREVIOUS", "MUSIC_STATUS", "VOLUME_SET",
  "TIME_QUERY", "DATE_QUERY", "DAY_QUERY", "WEATHER_QUERY", "ALARM_CREATE", "TIMER_CREATE", "CAMERA_OPEN", "SETTINGS_OPEN",
  "UNKNOWN",
];
/** Money, health and phone numbers: a voice can be imitated, so these also
 * need the phone's own unlock. */
const UNLOCK: Intent[] = ["FINANCE_LOOKUP", "EXPENSE_CREATE", "HEALTH_LOOKUP", "CONTACT_LOOKUP"];
export type Protection = "none" | "voice" | "unlock";
export const protectionOf = (intent: Intent): Protection =>
  PUBLIC.includes(intent) ? "none" : UNLOCK.includes(intent) ? "unlock" : "voice";

/** Does something at once, without asking first. If the words weren't clear,
 * Ram checks them before one of these. */
const ACTS_AT_ONCE: Intent[] = [
  "APP_LAUNCH", "MUSIC_PLAY", "MUSIC_PAUSE", "MUSIC_RESUME", "MUSIC_NEXT", "MUSIC_PREVIOUS", "VOLUME_SET", "ALARM_CREATE",
  "TIMER_CREATE", "CAMERA_OPEN", "SETTINGS_OPEN",
];
export const actsAtOnce = (intent: Intent): boolean => ACTS_AT_ONCE.includes(intent);

type Check = (value: unknown) => boolean;
const text = (max: number): Check => (v) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const integer = (min: number, max: number): Check => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const oneOf = (values: readonly string[]): Check => (v) => values.includes(v as string);
const CHECKS: Record<keyof Entities, Check> = {
  app: text(60), query: text(200), contact: text(80), message: text(1000), title: text(200), place: text(120),
  category: text(60), setting: oneOf(SETTINGS_PAGES), direction: oneOf(["up", "down", "mute"]),
  hour: integer(0, 23), minute: integer(0, 59), seconds: integer(1, 86_400), percent: integer(0, 100),
  day_offset: integer(-1, 7), amount: (v) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 100_000_000,
};

/** The server's answer is checked again here, just before anything acts on
 * it. Whatever doesn't fit becomes UNKNOWN. */
export function checkedCommand(raw: unknown): Command {
  const unknown: Command = { intent: "UNKNOWN", entities: {} };
  if (typeof raw !== "object" || raw === null) return unknown;
  const { intent, entities } = raw as { intent?: unknown; entities?: unknown };
  if (!INTENTS.includes(intent as Intent)) return unknown;
  const clean: Entities = {};
  for (const [name, value] of Object.entries((entities ?? {}) as Record<string, unknown>)) {
    if (value === null || value === undefined || value === "") continue;
    const check = CHECKS[name as keyof Entities];
    if (!check || !check(value)) return unknown;
    Object.assign(clean, { [name]: value });
  }
  return { intent: intent as Intent, entities: clean };
}
