import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi, testUser } from "../../test/api";
import type { SpeechRecognizerHandlers } from "../../services/speech";

const speech = vi.hoisted(() => ({
  android: true,
  access: "granted",
  turns: [] as { handlers: SpeechRecognizerHandlers; stopped: boolean }[],
  interrupt: () => {},
  released: 0,
  speak: vi.fn(async () => {}),
}));
const recorder = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));

vi.mock("../../store/AuthContext", () => ({ useAuth: () => ({ user: testUser }) }));
vi.mock("../../services/native", async () => ({ isAndroid: () => speech.android, SecureStore: (await import("../../test/secureStore")).fakeSecureStore }));
vi.mock("../../services/callRecorder", () => ({ isRecordingSupported: () => true, startRecording: recorder.start }));
vi.mock("../../services/speech", () => ({
  isSpeechRecognitionSupported: () => true,
  registerSpeechAudio: () => {},
  unlockSpeechAudio: async () => {},
  stopSpeaking: () => {},
  speak: speech.speak,
  microphoneAccess: async () => speech.access,
  requestMicrophone: async () => speech.access,
  openAppSettings: vi.fn(async () => {}),
  beginVoiceCall: async (onInterrupted: () => void) => {
    speech.interrupt = onInterrupted;
    return async () => void (speech.released += 1);
  },
  createSpeechRecognizer: (_: string, handlers: SpeechRecognizerHandlers) => {
    const turn = { handlers, stopped: false };
    speech.turns.push(turn);
    return { start: () => {}, stop: () => void (turn.stopped = true) };
  },
}));

import { CallScreen } from "./CallScreen";

const call = { id: "call1", conversation_id: "c1", language: "en", started_at: new Date().toISOString(), duration_seconds: 5 };
const exchange = { user_message: {}, assistant_message: { id: "m", content: "Good. What's next?", is_fallback: false } };
let api: ReturnType<typeof mockApi>;

beforeEach(() => {
  Object.assign(speech, { android: true, access: "granted", turns: [], released: 0 });
  speech.speak.mockClear();
  recorder.stop.mockReset();
  recorder.start.mockReset().mockResolvedValue({ stop: recorder.stop });
  api = mockApi({
    "POST /api/v1/calls": { status: 201, body: call },
    "POST /api/v1/calls/call1/end": { body: call },
    "POST /api/v1/conversations/c1/messages": { body: exchange },
  });
});

const open = () => render(<MemoryRouter><CallScreen /></MemoryRouter>);
const start = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
  await waitFor(() => expect(speech.turns).toHaveLength(1));
};
const microphoneOpen = () => speech.turns.some((turn) => !turn.stopped);

describe("CallScreen", () => {
  it("hears, answers aloud, then listens again", async () => {
    open();
    await start();
    act(() => speech.turns[0].handlers.onFinalResult("I finished it"));
    await waitFor(() => expect(speech.speak).toHaveBeenCalledWith("Good. What's next?", "en"));
    await waitFor(() => expect(speech.turns).toHaveLength(2));
    expect(speech.turns[0].stopped).toBe(true);
    expect(api.calls.find((c) => c.key.endsWith("/messages"))!.body).toEqual({ content: "I finished it" });
  });

  it("lets go of the microphone when the call ends", async () => {
    open();
    await start();
    await userEvent.click(screen.getByRole("button", { name: "End Call" }));
    expect(await screen.findByText("Call ended")).toBeInTheDocument();
    expect(microphoneOpen()).toBe(false);
    expect(speech.released).toBe(1);
  });

  it("lets go of everything and closes the call when the user leaves mid-call", async () => {
    recorder.stop.mockResolvedValue({ reference: "x.m4a", durationSeconds: 3 });
    const { unmount } = open();
    await userEvent.click(screen.getByRole("checkbox"));
    await start();
    unmount();
    await waitFor(() => expect(speech.released).toBe(1));
    expect(microphoneOpen()).toBe(false);
    expect(recorder.stop).toHaveBeenCalledOnce();
    await waitFor(() => expect(api.count("POST /api/v1/calls/call1/end")).toBe(1));
  });

  it("never opens the microphone if the user leaves while connecting", async () => {
    let connect = (_: Response) => {};
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      url.endsWith("/calls") ? new Promise<Response>((resolve) => (connect = resolve)) : Promise.resolve(new Response("{}"))));
    const { unmount } = open();
    await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    unmount();
    await act(async () => connect(new Response(JSON.stringify(call), { status: 201 })));
    await waitFor(() => expect(speech.released).toBe(1));
    expect(speech.turns).toHaveLength(0);
  });

  it("stops listening while muted", async () => {
    open();
    await start();
    await userEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(microphoneOpen()).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(microphoneOpen()).toBe(true);
  });

  it("stays silent with the speaker off but still replies", async () => {
    open();
    await start();
    await userEvent.click(screen.getByRole("button", { name: "Speaker on" }));
    const before = speech.turns.length;
    act(() => speech.turns.at(-1)!.handlers.onFinalResult("hello"));
    await waitFor(() => expect(speech.turns.length).toBeGreaterThan(before));
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it("waits for a tap after an interruption", async () => {
    open();
    await start();
    act(() => speech.interrupt());
    expect(microphoneOpen()).toBe(false);
    expect(screen.getByRole("alert")).toHaveTextContent("paused");
    await userEvent.click(screen.getByRole("button", { name: "Try voice again" }));
    expect(microphoneOpen()).toBe(true);
  });

  it("offers typing when recognition fails, and it works", async () => {
    open();
    await start();
    act(() => {
      speech.turns[0].handlers.onError?.("network");
      speech.turns[0].handlers.onEnd?.();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("lost its network");
    await userEvent.type(screen.getByLabelText("Talk to Ram"), "typed{Enter}");
    await waitFor(() => expect(speech.speak).toHaveBeenCalled());
  });

  it("explains the microphone before Android asks", async () => {
    speech.access = "prompt";
    open();
    await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
    expect(await screen.findByText(/only during a call you start/)).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
    speech.access = "granted";
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(speech.turns).toHaveLength(1));
  });

  it("works by typing when the microphone is blocked for good", async () => {
    speech.access = "blocked";
    open();
    await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
    expect(await screen.findByRole("button", { name: "Open Settings" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
    expect(await screen.findByLabelText("Talk to Ram")).toBeInTheDocument();
    expect(speech.turns).toHaveLength(0);
  });

  it("shows REC only while really recording, and says so when nothing was saved", async () => {
    recorder.stop.mockRejectedValue(new Error("empty"));
    open();
    expect(screen.queryByText(/REC/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox"));
    await start();
    expect(screen.getByLabelText("REC")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "End Call" }));
    expect(await screen.findByText("Nothing was recorded.")).toBeInTheDocument();
    expect(screen.queryByText("Recording saved to your device.")).not.toBeInTheDocument();
    expect(api.calls.at(-1)!.body).toEqual({});
  });
});
