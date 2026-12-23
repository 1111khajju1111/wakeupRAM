/** The user's own data for the engine, through the APIs the screens use. */
import { ApiError, NetworkError } from "../services/apiClient";
import { localIsoDate } from "../services/dates";
import { conversationsApi, countdownsApi, financeApi, habitsApi, healthApi, notificationsApi, tasksApi, todayApi, voiceApi } from "../services/domainApi";
import { notificationPermission } from "../services/nativeNotifications";
import { OfflineError, PhoneError, type Records } from "./engine";

/** A sleeping server can take a minute; nobody waits that long for an answer. */
const PATIENCE_MS = 25_000;

async function ask<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new OfflineError()), PATIENCE_MS); });
  try {
    return await Promise.race([request, late]);
  } catch (error) {
    if (error instanceof NetworkError) throw new OfflineError();
    if (error instanceof ApiError && error.status === 404) throw new PhoneError("NOT_FOUND");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const dayFromToday = (offset: number): string => {
  const now = new Date();
  return localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
};

/** Saves something new. If the connection drops, it is sent once more with the
 * same key, and the server makes sure it's saved only once. */
async function save<T>(send: (key: string) => Promise<T>): Promise<T> {
  const key = crypto.randomUUID();
  try {
    return await ask(send(key));
  } catch (error) {
    if (!(error instanceof OfflineError)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return ask(send(key));
  }
}

export function serverRecords(): Records {
  let conversation: { id: string; language: string } | null = null;
  return {
    tasks: async (offset) =>
      (await ask(tasksApi.list({ due_date: dayFromToday(offset) }))).map((task) => ({
        id: task.id, title: task.title, done: task.status !== "pending", mission: task.is_daily_mission,
      })),
    completeTask: async (id) => void (await ask(tasksApi.logAction(id, "completed"))),
    createTask: async (title, offset) => void (await save((key) => tasksApi.create({ title, due_date: dayFromToday(offset) }, key))),
    remind: async (title, at) => {
      await save((key) => notificationsApi.remind(title, at, key));
      // Saving it makes SessionEffects hand it to Android's alarms.
      const permission = await notificationPermission();
      return permission === "granted" || permission === "unsupported";
    },
    habits: async () =>
      (await ask(todayApi.get())).habits_due_today.map((habit) => ({ id: habit.id, title: habit.title, done: habit.completed_today })),
    completeHabit: async (id) => void (await ask(habitsApi.logCompletion(id))),
    health: async () => {
      const today = await ask(healthApi.today());
      return {
        water: today.water_ml_total,
        sleep: today.last_night_sleep?.duration_minutes ?? null,
        workout: today.workouts_today.reduce((total, workout) => total + workout.duration_minutes, 0),
      };
    },
    finance: async () => {
      const summary = await ask(financeApi.summary());
      return { spent: summary.expenses_logged_this_month, income: summary.income_logged_this_month };
    },
    addExpense: async (amount, category) => {
      const name = category.charAt(0).toUpperCase() + category.slice(1);
      await save((key) => financeApi.logExpense({ category: name, description: name, amount, spent_at: dayFromToday(0) }, key));
    },
    countdowns: async () =>
      (await ask(countdownsApi.list(true))).map((item) => ({ title: item.title, target: new Date(item.target_datetime) })),
    weather: (place) => ask(voiceApi.weather(place)),
    interpret: (text) => ask(voiceApi.interpret(text)),
    converse: async (text, language) => {
      if (conversation?.language !== language) {
        conversation = { id: (await ask(conversationsApi.create(undefined, language))).id, language };
      }
      return (await ask(conversationsApi.sendMessage(conversation.id, text))).assistant_message.content;
    },
    // History is a convenience; losing an entry must not disturb the command.
    record: (entry) => void voiceApi.record(entry).catch(() => undefined),
  };
}
