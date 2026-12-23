/** The Android side of the web layer, with the Kotlin plugins mocked. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ android: true }));
const widgets = vi.hoisted(() => ({ sessionChanged: vi.fn(async () => {}), refresh: vi.fn(async () => {}) }));
const voice = vi.hoisted(() => {
  const listeners = new Map<string, (data?: unknown) => void>();
  return {
    listeners,
    addListener: vi.fn(async (name: string, handler: (data?: unknown) => void) => {
      listeners.set(name, handler);
      return { remove: async () => void (listeners.get(name) === handler && listeners.delete(name)) };
    }),
    startListening: vi.fn(async () => {}),
    stopListening: vi.fn(async () => {}),
    beginCall: vi.fn(async () => {}),
    endCall: vi.fn(async () => {}),
    availability: vi.fn(async () => ({ microphone: true, recognition: true })),
    checkPermissions: vi.fn(async () => ({ microphone: "prompt" })),
    requestPermissions: vi.fn(async () => ({ microphone: "granted" })),
  };
});
const tray = vi.hoisted(() => ({
  checkPermissions: vi.fn(async () => ({ display: "granted" })),
  requestPermissions: vi.fn(async () => ({ display: "granted" })),
  createChannel: vi.fn(async () => {}),
  getPending: vi.fn(async () => ({ notifications: [] as { id: number }[] })),
  schedule: vi.fn(async (_: { notifications: { id: number; schedule?: unknown }[] }) => {}),
  cancel: vi.fn(async (_: unknown) => {}),
  removeAllDeliveredNotifications: vi.fn(async () => {}),
  addListener: vi.fn(),
}));

vi.mock("./native", async () => ({
  SecureStore: (await import("../test/secureStore")).fakeSecureStore,
  isAndroid: () => platform.android, WidgetBridge: widgets, VoiceNative: voice, CallRecorderNative: {},
}));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: tray }));

import { mockApi, signIn } from "../test/api";
import { DATA_CHANGED, emit } from "./events";
import { clearNativeNotifications, nativeId, syncNotifications } from "./nativeNotifications";
import { beginVoiceCall, createSpeechRecognizer, microphoneAccess } from "./speech";
import { connectWidgets, disconnectWidgets, keepWidgetsFresh, WIDGET_SESSION_KEY } from "./widgetSession";

const stored = () => localStorage.getItem(`CapacitorStorage.${WIDGET_SESSION_KEY}`);
const session = { "POST /api/v1/widgets/session": { status: 201, body: { token: "w1", user_id: "u1" } } };

beforeEach(() => {
  localStorage.clear();
  signIn();
  platform.android = true;
  voice.listeners.clear();
  vi.clearAllMocks();
});

describe("widget session", () => {
  it("stores what WidgetSession.kt reads, then tells the widgets", async () => {
    mockApi(session);
    await connectWidgets("u1", { fresh: true });
    expect(JSON.parse(stored()!)).toEqual({ token: "w1", userId: "u1", apiBaseUrl: "https://api.example.test" });
    expect(widgets.sessionChanged).toHaveBeenCalledWith({ signedOut: false });
  });

  it("reuses the credential on later starts but never for another account", async () => {
    const api = mockApi(session);
    await connectWidgets("u1", { fresh: true });
    await connectWidgets("u1", { fresh: false });
    expect(api.count("POST /api/v1/widgets/session")).toBe(1);
    await connectWidgets("u2", { fresh: false });
    expect(api.count("POST /api/v1/widgets/session")).toBe(2);
  });

  it("removes the credential before wiping the widgets on sign-out", async () => {
    mockApi(session);
    await connectWidgets("u1", { fresh: true });
    widgets.sessionChanged.mockImplementationOnce(async () => expect(stored()).toBeNull());
    await disconnectWidgets();
    expect(widgets.sessionChanged).toHaveBeenLastCalledWith({ signedOut: true });
  });

  it("refreshes widgets only for data they show", () => {
    const stop = keepWidgetsFresh();
    emit(DATA_CHANGED, "/api/v1/habits/1/logs");
    emit(DATA_CHANGED, "/api/v1/finance/income");
    stop();
    emit(DATA_CHANGED, "/api/v1/tasks");
    expect(widgets.refresh).toHaveBeenCalledOnce();
  });

  it("does nothing in a browser", async () => {
    platform.android = false;
    await connectWidgets("u1", { fresh: true });
    expect(stored()).toBeNull();
  });
});

describe("notification sync", () => {
  const item = (id: string, offsetMs: number) => ({
    id, title: id, body: "", source_type: "countdown", source_id: "c", status: "pending",
    trigger_at: new Date(Date.now() + offsetMs).toISOString(),
  });
  const api = (pending: unknown[]) =>
    mockApi({
      "POST /api/v1/notifications/refresh": { body: [] },
      "GET /api/v1/notifications": { body: pending },
      "PATCH /api/v1/notifications/due": {},
    });

  it("schedules what is ahead, shows what is due once, cancels what is gone", async () => {
    tray.getPending.mockResolvedValueOnce({ notifications: [{ id: 999 }, { id: nativeId("later") }] });
    const calls = api([item("later", 3_600_000), item("due", -1000)]);
    await syncNotifications();
    const sent = tray.schedule.mock.calls[0][0].notifications;
    expect(sent.find((n) => n.id === nativeId("later"))?.schedule).toMatchObject({ allowWhileIdle: true });
    expect(sent.find((n) => n.id === nativeId("due"))?.schedule).toBeUndefined();
    expect(tray.cancel).toHaveBeenCalledWith({ notifications: [{ id: 999 }] });
    expect(calls.calls.at(-1)).toMatchObject({ key: "PATCH /api/v1/notifications/due", body: { status: "delivered" } });
  });

  it("never prompts for permission by itself", async () => {
    tray.checkPermissions.mockResolvedValueOnce({ display: "prompt" });
    const calls = api([]);
    await syncNotifications();
    expect(tray.requestPermissions).not.toHaveBeenCalled();
    expect(calls.calls).toHaveLength(0);
  });

  it("clears everything on sign-out", async () => {
    tray.getPending.mockResolvedValueOnce({ notifications: [{ id: 5 }] });
    await clearNativeNotifications();
    expect(tray.cancel).toHaveBeenCalledWith({ notifications: [{ id: 5 }] });
    expect(tray.removeAllDeliveredNotifications).toHaveBeenCalled();
  });

  it("gives every id a valid, stable Android integer", () => {
    const ids = Array.from({ length: 500 }, (_, n) => nativeId(`${n}-aaaa-${n * 7919}`));
    expect(ids.every((id) => Number.isInteger(id) && id > 0 && id <= 0x7fffffff)).toBe(true);
    expect(nativeId("x")).toBe(nativeId("x"));
  });
});

describe("native speech", () => {
  const handlers = () => ({ onInterimResult: vi.fn(), onFinalResult: vi.fn(), onError: vi.fn(), onEnd: vi.fn() });

  it("passes a turn through and ends it once", async () => {
    const h = handlers();
    createSpeechRecognizer("mixed", h).start();
    await vi.waitFor(() => expect(voice.startListening).toHaveBeenCalledWith({ language: "mixed" }));
    const { partial, final, end } = Object.fromEntries(voice.listeners);
    partial({ text: "hel" });
    final({ text: "hello" });
    end();
    end();
    expect(h.onInterimResult).toHaveBeenCalledWith("hel");
    expect(h.onFinalResult).toHaveBeenCalledWith("hello");
    expect(h.onEnd).toHaveBeenCalledOnce();
  });

  it("closes the microphone when stopped while still starting", async () => {
    let started = () => {};
    voice.startListening.mockImplementationOnce(() => new Promise((resolve) => (started = resolve as () => void)));
    const h = handlers();
    const recognizer = createSpeechRecognizer("en", h);
    recognizer.start();
    await vi.waitFor(() => expect(voice.startListening).toHaveBeenCalled());
    recognizer.stop();
    started();
    await vi.waitFor(() => expect(voice.stopListening).toHaveBeenCalledTimes(2));
    expect(h.onEnd).not.toHaveBeenCalled();
  });

  it("reports a refused microphone as permission_denied", async () => {
    voice.startListening.mockRejectedValueOnce(Object.assign(new Error(), { code: "permission_denied" }));
    const h = handlers();
    createSpeechRecognizer("en", h).start();
    await vi.waitFor(() => expect(h.onEnd).toHaveBeenCalled());
    expect(h.onError).toHaveBeenCalledWith("permission_denied");
  });

  it("always releases the call", async () => {
    const release = await beginVoiceCall(vi.fn());
    await release();
    expect(voice.endCall).toHaveBeenCalledOnce();
    expect(voice.listeners.has("interrupted")).toBe(false);
  });

  it.each([
    ["granted", "granted"], ["prompt", "prompt"], ["prompt-with-rationale", "prompt"], ["denied", "blocked"],
  ])("permission %s means %s", async (native, expected) => {
    voice.checkPermissions.mockResolvedValueOnce({ microphone: native });
    expect(await microphoneAccess()).toBe(expected);
  });

  it("notices a device without a microphone", async () => {
    voice.availability.mockResolvedValueOnce({ microphone: false, recognition: true });
    expect(await microphoneAccess()).toBe("missing");
  });
});
