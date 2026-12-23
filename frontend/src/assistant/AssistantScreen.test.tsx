import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../i18n";
import type { HeardTurn } from "../services/native";
import { mockApi, testUser } from "../test/api";

const native = vi.hoisted(() => {
  const ok = () => Promise.resolve();
  return {
    texts: [] as string[],
    turns: [] as (Partial<HeardTurn> | Error | "wait")[],
    HeyRam: {
      checkPermissions: vi.fn(), requestPermissions: vi.fn(), status: vi.fn(), listen: vi.fn(), takeWake: vi.fn(), cancel: vi.fn(ok),
      recognise: vi.fn(), audio: vi.fn(), forget: vi.fn(ok), authenticate: vi.fn(), setHandsFree: vi.fn(ok),
      addListener: vi.fn(() => Promise.resolve({ remove: ok })),
    },
    PhoneActions: { listApps: vi.fn(), launchApp: vi.fn(ok), checkPermissions: vi.fn(), requestPermissions: vi.fn(), listContacts: vi.fn(), openWhatsApp: vi.fn(ok), openSettings: vi.fn(ok) },
    VoiceNative: { speak: vi.fn(ok), stopSpeaking: vi.fn(ok) },
  };
});
vi.mock("../services/native", async () => ({ ...native, isAndroid: () => true, SecureStore: (await import("../test/secureStore")).fakeSecureStore }));
vi.mock("../store/AuthContext", () => ({ useAuth: () => ({ user: testUser }) }));

import { AssistantScreen } from "./AssistantScreen";

const SETTINGS = { speech_language: "mixed", reply_language: "auto", speaking_speed: 1, speaking_volume: 1, music_app: null, favourite_playlist: null, weather_place: null, backup_nicknames: false, online_recognition: false, history_enabled: true, history_days: 30 };
let api: ReturnType<typeof mockApi>;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  native.texts = []; native.turns = [];
  let id = 0;
  const turn = () => {
    const next = native.turns.shift() ?? { heard: false };
    if (next === "wait") return new Promise(() => undefined);
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({ id: ++id, heard: true, speaker: { status: "verified", blocked: false }, ...next });
  };
  native.HeyRam.listen.mockImplementation(turn);
  native.HeyRam.takeWake.mockImplementation(turn);
  native.HeyRam.recognise.mockImplementation(async () => ({ text: native.texts.shift() ?? "" }));
  native.HeyRam.checkPermissions.mockResolvedValue({ microphone: "granted" });
  native.HeyRam.status.mockResolvedValue({ challenge: false });
  native.PhoneActions.listApps.mockResolvedValue({ apps: [{ id: "com.example.insta", label: "Instagram" }] });
  native.PhoneActions.checkPermissions.mockResolvedValue({ contacts: "granted" });
  native.PhoneActions.listContacts.mockResolvedValue({ contacts: [{ id: "1", name: "Amma", numbers: [{ number: "+919876543210", label: "Mobile" }] }] });
  // No server voice: the phone's own voice speaks.
  api = mockApi({ "GET /api/v1/voice/settings": { body: SETTINGS }, "POST /api/v1/voice/tts": { status: 502 }, "POST /api/v1/voice/commands": { body: null } });
});

let go: (path: string) => void;
// eslint-disable-next-line react-hooks/globals -- hands the test a way to navigate
function Navigator() { go = useNavigate(); return null; }
const open = (path = "/assistant") => render(
  <MemoryRouter initialEntries={[path]}><Navigator /><Routes><Route path="/assistant" element={<AssistantScreen />} /></Routes></MemoryRouter>);
const spoken = () => native.VoiceNative.speak.mock.calls.map(([call]: unknown[]) => (call as { text: string }).text);
const talk = () => userEvent.click(screen.getByRole("button", { name: "Talk to Ram" }));

describe("AssistantScreen on Android", () => {
  it("tap, speak, and the app opens", async () => {
    native.turns = [{}]; native.texts = ["Open Instagram"];
    open();
    await talk();
    await waitFor(() => expect(native.PhoneActions.launchApp).toHaveBeenCalledWith({ id: "com.example.insta" }));
    expect(screen.getByText("“Open Instagram”")).toBeVisible();
    expect(screen.getByText("VOICE MATCHED")).toBeVisible();
    expect(spoken()).toEqual(["Opening Instagram."]);
    expect(api.calls.find((c) => c.key === "POST /api/v1/voice/commands")?.body).toEqual({ intent: "APP_LAUNCH", risk: "LOW", outcome: "opened", source: "tap", speaker: "verified" });
    expect(native.HeyRam.audio).not.toHaveBeenCalled(); // audio stays on the phone unless chosen
    expect(native.HeyRam.forget).toHaveBeenCalled();
  });

  it("“Hey Ram” alone gets an answer, then the command; the recording in progress isn't cancelled", async () => {
    native.turns = [{ heard: false }, {}]; native.texts = ["what time is it"];
    open("/assistant?wake=1");
    await waitFor(() => expect(spoken()).toHaveLength(2));
    expect(spoken()[0]).toBe("Yes. I'm listening.");
    expect(spoken()[1]).toMatch(/^It's /);
    expect(native.HeyRam.cancel).not.toHaveBeenCalled();
  });

  it("“Hey Ram, open Instagram” in one breath needs no second question, and works again while here", async () => {
    native.turns = [{}, {}]; native.texts = ["Hey Ram, open Instagram", "hey ram open instagram"];
    open("/assistant?wake=1");
    await waitFor(() => expect(native.PhoneActions.launchApp).toHaveBeenCalledTimes(1));
    act(() => go("/assistant?wake=1"));
    await waitFor(() => expect(native.PhoneActions.launchApp).toHaveBeenCalledTimes(2));
  });

  it("shows the person and message, and a tapped Yes opens WhatsApp", async () => {
    native.turns = [{}, "wait"]; native.texts = ["Mummy ki good morning message pampinchu"];
    open();
    await talk();
    await userEvent.click(await screen.findByRole("button", { name: "Yes" }));
    await waitFor(() => expect(native.PhoneActions.openWhatsApp).toHaveBeenCalledWith({ number: "+919876543210", text: "Good morning!" }));
  });

  it.each(["Cancel", "Stop"])("%s ends it and nothing is opened", async (name) => {
    native.turns = [{}, "wait"]; native.texts = ["send a good morning message to mummy"];
    open();
    await talk();
    await screen.findByRole("button", { name: "Yes" });
    await userEvent.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Yes" })).toBeNull());
    expect(native.PhoneActions.openWhatsApp).not.toHaveBeenCalled();
  });

  it("explains the microphone before Android asks", async () => {
    native.HeyRam.checkPermissions.mockResolvedValue({ microphone: "prompt" });
    native.HeyRam.requestPermissions.mockResolvedValue({ microphone: "denied" });
    open();
    await talk();
    expect(native.HeyRam.requestPermissions).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(native.PhoneActions.openSettings).toHaveBeenCalledWith({ page: "app" });
    expect(native.HeyRam.listen).not.toHaveBeenCalled();
  });

  it("a stranger is asked to unlock, and refused without it", async () => {
    native.turns = [{ speaker: { status: "unknown", blocked: false } }]; native.texts = ["how much did I spend this month"];
    native.HeyRam.authenticate.mockResolvedValue({ passed: false, reason: "refused" });
    open();
    await talk();
    await waitFor(() => expect(spoken().at(-1)).toBe("Then I can't do that."));
    expect(screen.getByText("VOICE NOT RECOGNISED")).toBeVisible();
    expect(api.count("GET /api/v1/finance/summary")).toBe(0);
  });

  it("says what to do when the phone can't turn speech into words, and typing still works", async () => {
    native.turns = [{}]; native.HeyRam.recognise.mockRejectedValue(new Error("x"));
    open();
    await talk();
    expect(await screen.findByRole("alert")).toHaveTextContent("Turn on online recognition");
    await userEvent.type(screen.getByLabelText("Type a command"), "open instagram{Enter}");
    await waitFor(() => expect(native.PhoneActions.launchApp).toHaveBeenCalled());
  });

  it("sends the recording only when online recognition is on, and falls back to the phone", async () => {
    api.routes["GET /api/v1/voice/settings"] = { body: { ...SETTINGS, online_recognition: true } };
    native.HeyRam.audio.mockResolvedValue({ wav: btoa("RIFF") });
    native.turns = [{}]; native.texts = ["open instagram"];
    open();
    await talk(); // the mock has no transcribe route, so the request fails like a dead connection
    await waitFor(() => expect(native.PhoneActions.launchApp).toHaveBeenCalled());
    expect(native.HeyRam.audio).toHaveBeenCalledOnce();
  });
});

describe("while the server sleeps", () => {
  it("phone commands don't wait for it: the phone's own voice speaks and the app opens", async () => {
    localStorage.setItem(`CapacitorStorage.wake_up_ram.voice_settings.${testUser.id}`, JSON.stringify(SETTINGS));
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    native.turns = [{}, {}]; native.texts = ["open instagram", "open instagram"];
    open();
    await talk();
    await waitFor(() => expect(native.PhoneActions.launchApp).toHaveBeenCalledTimes(1), { timeout: 8_000 });
    expect(spoken()).toEqual(["Opening Instagram."]);
    await talk(); // now known to be slow, so this time it isn't waited for
    await waitFor(() => expect(native.PhoneActions.launchApp).toHaveBeenCalledTimes(2), { timeout: 1_000 });
  }, 15_000);
});
