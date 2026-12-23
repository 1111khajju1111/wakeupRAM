import { beforeEach, describe, expect, it, vi } from "vitest";

const tts = vi.hoisted(() => vi.fn());
const phone = vi.hoisted(() => ({ speak: vi.fn(async () => {}), stopSpeaking: vi.fn(async () => {}) }));
vi.mock("./domainApi", () => ({ voiceApi: { tts } }));
vi.mock("./native", () => ({ isAndroid: () => true, VoiceNative: phone }));

import { registerSpeechAudio, speak, speechPieces, stopSpeaking } from "./speech";

const FIRST = "You have three tasks left for today, Ram.";
const SECOND = "The first is the resume, and it has been waiting since Tuesday, so start there and give it one quiet hour.";
let audio: HTMLAudioElement;
let played: number;
/** jsdom can't play sound: each piece "ends" as soon as it starts. */
let ends: boolean;

beforeEach(() => {
  vi.clearAllMocks();
  tts.mockImplementation(async () => new Blob(["x"]));
  played = 0; ends = true;
  audio = document.createElement("audio");
  audio.pause = () => {}; audio.load = () => {};
  audio.play = async () => { played += 1; if (ends) setTimeout(() => audio.onended?.(new Event("ended"))); };
  URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => {};
  registerSpeechAudio(audio);
});

describe("speaking", () => {
  it("keeps short sentences together and splits long replies", () => {
    expect(speechPieces("Yes. Done. Good night.")).toEqual(["Yes. Done. Good night."]);
    expect(speechPieces(`${FIRST} ${SECOND}`)).toEqual([FIRST, SECOND]);
    expect(speechPieces("  ")).toEqual([]);
    expect(speechPieces("ఈ రోజు మూడు పనులు ఉన్నాయి. మొదటిది resume.").join(" ")).toContain("resume");
  });

  it("asks for the second piece while the first plays", async () => {
    ends = false;
    const done = speak(`${FIRST} ${SECOND}`, "en");
    await vi.waitFor(() => expect(tts).toHaveBeenCalledTimes(2));
    expect(played).toBe(1);
    ends = true;
    audio.onended!(new Event("ended"));
    await done;
    expect(played).toBe(2);
  });

  it("when the server's voice fails midway, the phone says only the rest", async () => {
    tts.mockImplementation(async (text: string) => {
      if (text !== FIRST) throw new Error("502");
      return new Blob(["x"]);
    });
    const onStart = vi.fn();
    await speak(`${FIRST} Again: ${SECOND}`, "en", undefined, { onStart });
    expect(phone.speak).toHaveBeenCalledWith({ text: `Again: ${SECOND}`, language: "en" });
    expect(onStart).toHaveBeenCalledOnce();
  });

  it("Stop during the first piece means the second is never played", async () => {
    ends = false;
    const onEnd = vi.fn();
    void speak(`${FIRST} Then: ${SECOND}`, "en", onEnd);
    await vi.waitFor(() => expect(played).toBe(1));
    stopSpeaking();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(played).toBe(1);
    expect(phone.speak).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });
});
