import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantEngine, Interrupted, OfflineError, PhoneError, type Ports, type Prompt, type SpeakerStatus, type Turn } from "./engine";

const CONTACTS = [
  { id: "1", name: "Amma", numbers: [{ number: "+919876543210", label: "Mobile" }] },
  { id: "2", name: "Ravi Kumar", numbers: [{ number: "+911111111111", label: "Mobile" }] },
  { id: "3", name: "Ravi Teja", numbers: [{ number: "+912222222222", label: "Mobile" }, { number: "+913333333333", label: "Work" }] },
  { id: "4", name: "Kiran", numbers: [] },
];

let said: string[];
let prompts: Prompt[];
let answers: (Partial<Turn> | null)[];
let order: string[];
let nicknames: { contact: Record<string, string>; app: Record<string, string> };
let ports: Ports & { phone: NonNullable<Ports["phone"]> };

beforeEach(() => {
  said = []; prompts = []; answers = []; order = []; nicknames = { contact: {}, app: {} };
  const act = <T,>(name: string, value: T) => vi.fn(async () => { order.push(name); return value; });
  ports = {
    phone: {
      listApps: vi.fn(async () => ["Instagram", "YT Music", "WhatsApp"].map((label) => ({ id: `app.${label}`, label }))),
      launchApp: act("launch", undefined), playMusic: act("play", { started: true, known: true }),
      mediaKey: act("key", { before: true, playing: false }), musicPlaying: act("state", true), setVolume: act("volume", 40),
      contacts: vi.fn(async () => CONTACTS), openWhatsApp: act("whatsapp", undefined), call: act("call", { calling: true }),
      openRecentCalls: act("recent", undefined), setAlarm: act("alarm", { confirmed: true }), setTimer: act("timer", undefined),
      openCamera: act("camera", undefined), navigate: act("navigate", undefined), openSettings: act("settings", undefined),
    },
    records: {
      tasks: vi.fn(async () => [
        { id: "t1", title: "DSA practice", done: false, mission: true }, { id: "t2", title: "Submit record", done: false, mission: false }]),
      completeTask: act("completeTask", undefined), createTask: act("createTask", undefined), remind: act("remind", true),
      habits: vi.fn(async () => [{ id: "h1", title: "Walk", done: true }, { id: "h2", title: "Read", done: false }]),
      completeHabit: act("completeHabit", undefined), health: act("health", { water: 1500, sleep: 400, workout: 20 }),
      finance: act("finance", { spent: 1200, income: 5000 }), addExpense: act("addExpense", undefined),
      countdowns: vi.fn(async () => [{ title: "My Birthday", target: new Date(2026, 11, 28, 0, 0) }]),
      weather: vi.fn(async () => ({ place: "Guntur", temperature_c: 28, condition: "clear", today_max_c: 31, rain_chance_percent: 0, tomorrow_min_c: 20, tomorrow_max_c: 30, tomorrow_rain_chance_percent: null })),
      interpret: vi.fn(async () => ({ intent: "GENERAL_CONVERSATION", entities: {} })),
      converse: vi.fn(async () => "Start with five minutes."), record: vi.fn(),
    },
    preferences: () => ({ replyLanguage: "auto", musicApp: null, playlist: null, weatherPlace: "Guntur", challenge: false }),
    savePreference: vi.fn(async () => undefined),
    nicknames: async (kind) => nicknames[kind],
    saveNickname: vi.fn(async () => undefined),
    speak: vi.fn(async (text: string) => { said.push(text); order.push("speak"); }),
    answer: vi.fn(async (prompt: Prompt, source) => {
      prompts.push(prompt);
      const next = answers.shift();
      return next ? { text: "", source, speaker: "verified" as const, ...next } : null;
    }),
    unlock: vi.fn(async () => ({ passed: true })),
    now: () => new Date(2026, 11, 18, 20, 5),
    random: () => 0.35,
    show: vi.fn(),
  };
});

const tell = (text: string, over: Partial<Turn> = {}) =>
  new AssistantEngine(ports).handle({ text, source: "wake", speaker: "verified", ...over });
const recorded = () => vi.mocked(ports.records.record).mock.calls.map(([entry]) => entry);
const strangers: SpeakerStatus[] = ["unknown", "too_short"];

describe("simple commands", () => {
  it("speaks before another app covers the screen", async () => {
    await tell("open Instagram");
    expect(said).toEqual(["Opening Instagram."]);
    expect(order).toEqual(["speak", "launch"]);
    expect(recorded()).toEqual([{ intent: "APP_LAUNCH", risk: "LOW", outcome: "opened", source: "wake", speaker: "verified" }]);
  });
  it("says when an app is missing or won't open", async () => {
    answers = [{ text: "Disney" }];
    await tell("open Netflix");
    expect(said).toEqual(["I can't find netflix on this phone. Which app is it?", "I can't find Disney on this phone."]);
    ports.phone.launchApp = vi.fn(async () => { throw new PhoneError("NOT_INSTALLED"); });
    await tell("open Instagram");
    expect(said.at(-1)).toContain("didn't work");
    expect(recorded().map((r) => r.outcome)).toEqual(["failed", "failed"]);
  });
  it("tells the time, the day and the days left from the phone's clock, without the model", async () => {
    await tell("what time is it");
    await tell("what day is it tomorrow");
    await tell("how many days until my birthday");
    expect(said[0]).toMatch(/8:05/);
    expect(said.slice(1)).toEqual(["Tomorrow is Saturday.", "10 days until My Birthday."]);
    expect(ports.records.interpret).not.toHaveBeenCalled();
  });
  it("answers in Telugu when spoken to in Telugu", async () => {
    await tell("ippudu time entha?");
    expect(said[0]).toMatch(/[\u0C00-\u0C7F]/);
    expect(vi.mocked(ports.speak).mock.calls[0][1]).toBe("mixed");
  });
  it("only the Android app can act on the phone", async () => {
    ports.phone = null as never;
    await tell("open Instagram");
    expect(said).toEqual(["That needs the Android app."]);
  });
  it("sets an alarm and says the time it set; doubts it when Android can't confirm", async () => {
    await tell("set an alarm for 5:30 am");
    expect(ports.phone.setAlarm).toHaveBeenCalledWith(5, 30);
    expect(said[0]).toMatch(/Alarm set for 5:30/);
    ports.phone.setAlarm = vi.fn(async () => ({ confirmed: false }));
    await tell("set an alarm for 6 am");
    expect(said.at(-1)).toContain("Check that it's there");
  });
  it("asks for what's missing", async () => {
    answers = [{ text: "7 in the morning" }, { text: "ten minutes" }];
    await tell("set an alarm");
    await tell("set a timer");
    expect(ports.phone.setAlarm).toHaveBeenCalledWith(7, 0);
    expect(ports.phone.setTimer).toHaveBeenCalledWith(600);
  });
});

describe("music is never claimed to play when it isn't", () => {
  it("stays quiet when music started", async () => {
    await tell("play Naatu Naatu");
    expect(ports.phone.playMusic).toHaveBeenCalledWith("app.YT Music", "naatu naatu");
    expect(said).toEqual(["Asking YT Music for naatu naatu."]);
    expect(recorded()[0].outcome).toBe("done");
  });
  it("says so when nothing started", async () => {
    ports.phone.playMusic = vi.fn(async () => ({ started: false, known: true }));
    await tell("play Naatu Naatu");
    expect(said[1]).toContain("nothing started playing");
    expect(recorded()[0].outcome).toBe("opened");
  });
  it("pausing nothing isn't a success", async () => {
    ports.phone.mediaKey = vi.fn(async () => ({ before: false, playing: false }));
    await tell("pause the music");
    expect(said).toEqual(["Nothing is playing."]);
  });
  it("asks once which music app to use", async () => {
    ports.phone.listApps = async () => ["YT Music", "Spotify"].map((label) => ({ id: label, label }));
    answers = [{ text: "Spotify" }];
    await tell("play Naatu Naatu");
    expect(prompts[0].choices).toEqual(["YT Music", "Spotify"]);
    expect(ports.savePreference).toHaveBeenCalledWith({ musicApp: "Spotify" });
  });
});

describe("messages and calls", () => {
  it("reads back the person and the words, and needs a yes", async () => {
    answers = [{ text: "yes" }];
    await tell("send a good morning message to mummy");
    expect(prompts[0]).toMatchObject({ confirm: true });
    expect(prompts[0].text).toContain("Amma, number ending 3 2 1 0: “Good morning!”");
    expect(ports.phone.openWhatsApp).toHaveBeenCalledWith("+919876543210", "Good morning!");
    expect(said.at(-1)).toContain("Tap Send");
    expect(said.join(" ")).not.toMatch(/\bsent\b/i);
    expect(recorded()[0]).toMatchObject({ risk: "HIGH", outcome: "opened" });
  });
  it.each([["no"], ["yes wait no"], ["stop"]])("does nothing after “%s”", async (text) => {
    answers = [{ text }];
    await tell("send a good morning message to mummy");
    expect(ports.phone.openWhatsApp).not.toHaveBeenCalled();
    expect(said.at(-1)).toBe("Cancelled.");
  });
  it("silence and mumbling are not a yes", async () => {
    await tell("call mummy");
    answers = [{ text: "maybe later" }, { text: "hmm" }];
    await tell("call mummy");
    expect(ports.phone.call).not.toHaveBeenCalled();
  });
  it("asks which Ravi and which number, then remembers the person", async () => {
    answers = [{ text: "Teja" }, { text: "the second one" }, { text: "yes" }];
    await tell("message Ravi saying hello");
    expect(prompts[0].choices).toEqual(["Ravi Kumar", "Ravi Teja"]);
    expect(prompts[1].choices).toEqual(["Mobile 2 2 2 2", "Work 3 3 3 3"]);
    expect(ports.phone.openWhatsApp).toHaveBeenCalledWith("+913333333333", "Hello!");
    expect(ports.saveNickname).toHaveBeenCalledWith("contact", "ravi", expect.objectContaining({ id: "3", name: "Ravi Teja" }));
  });
  it("handles no contacts access, no such person, no number, no WhatsApp", async () => {
    await tell("call Suresh");
    await tell("call Kiran");
    ports.phone.openWhatsApp = vi.fn(async () => { throw new PhoneError("NOT_INSTALLED"); });
    answers = [{ text: "yes" }];
    await tell("send good morning to mummy");
    ports.phone.contacts = async () => null;
    await tell("call mummy");
    expect([said[0], said[1], said.at(-2), said.at(-1)]).toEqual([
      "I can't find suresh in your contacts.", "Kiran has no number I can use.", "WhatsApp isn't installed on this phone.", "I can't look people up without contacts."]);
  });
});

describe("who is speaking", () => {
  it.each(strangers)("a voice that is %s can ask the time but nothing personal", async (speaker) => {
    ports.unlock = vi.fn(async () => ({ passed: false }));
    await tell("what time is it", { speaker });
    for (const text of ["how much did I spend this month", "what are my tasks", "call mummy", "send hi to mummy", "what did I tell you yesterday", "how much water did I drink", "show my habits", "how many days until my birthday", "what is mummy number"]) {
      await tell(text, { speaker });
    }
    const { records, phone } = ports;
    for (const call of [records.finance, records.tasks, records.converse, records.health, records.habits, records.countdowns, phone.contacts, phone.call]) expect(call).not.toHaveBeenCalled();
    expect(recorded().map((r) => r.outcome)).toEqual(["done", ...Array(9).fill("refused")]);
    expect(recorded()[1].speaker).toBe("unknown");
  });
  it("the owner can always get in with the phone's unlock", async () => {
    await tell("how much did I spend this month", { speaker: "unknown" });
    expect(said).toEqual([expect.stringContaining("don't recognise this voice"), "This month you've logged ₹1,200 spent and ₹5,000 received."]);
    expect(recorded()[0].speaker).toBe("device_unlock");
  });
  it("money, health and numbers need the phone's unlock as well as the voice, once in five minutes", async () => {
    let clock = new Date(2026, 11, 18, 20, 5).getTime();
    ports.now = () => new Date(clock);
    const memory = { lastSaid: null };
    const say = (text: string, speaker: SpeakerStatus = "verified") =>
      new AssistantEngine(ports, memory).handle({ text, source: "wake", speaker });
    await say("what are my tasks");
    expect(ports.unlock).not.toHaveBeenCalled();
    await say("how much did I spend this month");
    await say("how much water did I drink");
    expect(ports.unlock).toHaveBeenCalledTimes(1);
    clock += 6 * 60_000;
    await say("what is mummy number");
    expect(ports.unlock).toHaveBeenCalledTimes(2);
    // A stranger ends it at once.
    ports.unlock = vi.fn(async () => ({ passed: false }));
    await say("what are my tasks", "unknown");
    await say("how much did I spend this month");
    expect(ports.unlock).toHaveBeenCalledTimes(2);
    expect(ports.records.finance).toHaveBeenCalledTimes(1);
  });
  it("a voice alone can't record an expense, even with a yes", async () => {
    ports.unlock = vi.fn(async () => ({ passed: false }));
    answers = [{ text: "yes" }];
    await tell("I spent 250 rupees on food");
    expect(ports.records.addExpense).not.toHaveBeenCalled();
  });
  it("a recording of the owner is refused and recorded as one", async () => {
    ports.unlock = vi.fn(async () => ({ passed: false }));
    await tell("what are my tasks", { speaker: "replayed" });
    expect(said[0]).toContain("like a recording");
    expect(ports.records.tasks).not.toHaveBeenCalled();
    expect(recorded()[0]).toMatchObject({ outcome: "refused", speaker: "replayed" });
  });
  it("after too many strangers even a match needs the unlock", async () => {
    await tell("what are my tasks", { blocked: true });
    expect(ports.unlock).toHaveBeenCalledOnce();
  });
  it("without a voice profile, a touch is enough but “Hey Ram” isn't", async () => {
    await tell("what are my tasks", { speaker: "not_enrolled", source: "tap" });
    expect(ports.unlock).not.toHaveBeenCalled();
    await tell("what are my tasks", { speaker: "not_enrolled", source: "wake" });
    expect(ports.unlock).toHaveBeenCalledOnce();
  });
  it("a stranger can't say yes to the owner's message", async () => {
    ports.unlock = vi.fn(async () => ({ passed: false }));
    answers = [{ text: "yes", speaker: "unknown" }];
    await tell("send a good morning message to mummy");
    expect(ports.phone.openWhatsApp).not.toHaveBeenCalled();
  });
  it("a tapped yes counts", async () => {
    answers = [{ text: "yes", source: "typed", speaker: "not_checked" }];
    await tell("call mummy");
    expect(ports.phone.call).toHaveBeenCalledOnce();
    expect(ports.unlock).not.toHaveBeenCalled();
  });
  it("the digits check stops a recording of the owner", async () => {
    const base = ports.preferences();
    ports.preferences = () => ({ ...base, challenge: true });
    ports.unlock = vi.fn(async () => ({ passed: false }));
    answers = [{ text: "yes" }, { text: "yes" }];
    await tell("call mummy");
    expect(ports.phone.call).not.toHaveBeenCalled();
    answers = [{ text: "yes" }, { text: "three 3 three, three" }];
    await tell("call mummy");
    expect(ports.phone.call).toHaveBeenCalledOnce();
  });
  it("doesn't repeat private words to a stranger", async () => {
    const engine = new AssistantEngine(ports);
    await engine.handle({ text: "how much did I spend this month", source: "wake", speaker: "verified" });
    ports.unlock = vi.fn(async () => ({ passed: false }));
    await engine.handle({ text: "say that again", source: "wake", speaker: "unknown" });
    expect(said.filter((s) => s.includes("₹"))).toHaveLength(1);
    await engine.handle({ text: "say that again", source: "wake", speaker: "verified" });
    expect(said.filter((s) => s.includes("₹"))).toHaveLength(2);
  });
});

describe("unclear speech", () => {
  it("is checked before something happens", async () => {
    answers = [{ text: "no" }, { text: "yes" }];
    await tell("open Instagram", { unclear: true });
    expect(prompts[0].text).toContain("I heard “open Instagram”");
    expect(ports.phone.launchApp).not.toHaveBeenCalled();
    await tell("open Instagram", { unclear: true });
    expect(ports.phone.launchApp).toHaveBeenCalledOnce();
  });
  it("isn't checked for a harmless answer, or twice when Ram asks anyway", async () => {
    await tell("what time is it", { unclear: true });
    answers = [{ text: "yes" }];
    await tell("send a good morning message to mummy", { unclear: true });
    expect(prompts).toHaveLength(1);
  });
  it("an unclear yes is not a yes", async () => {
    answers = [{ text: "yes", unclear: true }, { text: "yes", unclear: true }];
    await tell("send a good morning message to mummy");
    expect(ports.phone.openWhatsApp).not.toHaveBeenCalled();
  });
});

describe("what Ram is taught", () => {
  it("an app's own name for the user", async () => {
    answers = [{ text: "YT Music" }];
    await tell("open songs");
    expect(ports.saveNickname).toHaveBeenCalledWith("app", "songs", { id: "app.YT Music", name: "YT Music" });
    nicknames.app = { songs: "YT Music" };
    await tell("open songs");
    expect(ports.phone.launchApp).toHaveBeenLastCalledWith("app.YT Music");
    expect(prompts).toHaveLength(1);
  });
  it("the favourite playlist, asked once", async () => {
    answers = [{ text: "Morning fire" }];
    await tell("play my favourite playlist");
    expect(ports.savePreference).toHaveBeenCalledWith({ playlist: "Morning fire" });
    const base = ports.preferences();
    ports.preferences = () => ({ ...base, playlist: "Morning fire" });
    await tell("play my favourite playlist");
    expect(ports.phone.playMusic).toHaveBeenLastCalledWith("app.YT Music", "Morning fire");
  });
});

describe("reminders", () => {
  it("reads back the day and time", async () => {
    answers = [{ text: "yes" }, { text: "yes" }];
    await tell("remind me to call Ravi at 9 pm");
    expect(prompts[0].text).toMatch(/“Call Ravi” today at 9:00.pm/i);
    expect(ports.records.remind).toHaveBeenCalledWith("Call Ravi", new Date(2026, 11, 18, 21, 0));
    await tell("remind me to run at 6 am");
    expect(prompts[1].text).toContain("tomorrow");
    expect(ports.records.remind).toHaveBeenLastCalledWith("Run", new Date(2026, 11, 19, 6, 0));
  });
  it("asks for what and when, and admits when the phone can't show it", async () => {
    ports.records.remind = vi.fn(async () => false);
    answers = [{ text: "Drink water" }, { text: "in ten minutes" }, { text: "yes" }];
    await tell("set a reminder");
    expect(ports.records.remind).toHaveBeenCalledWith("Drink water", new Date(2026, 11, 18, 20, 15));
    expect(said.at(-1)).toContain("turn on notifications");
  });
  it("saves nothing after a no", async () => {
    answers = [{ text: "no" }];
    await tell("remind me to call Ravi at 9 pm");
    expect(ports.records.remind).not.toHaveBeenCalled();
  });
});

describe("records", () => {
  it("reads the mission first", async () => {
    await tell("what is my mission today");
    expect(said).toEqual(["Mission: DSA practice. 1 task besides it: Submit record."]);
  });
  it("changes nothing before a yes", async () => {
    answers = [{ text: "no" }, { text: "yes" }, { text: "yes" }];
    await tell("mark DSA practice as done");
    expect(ports.records.completeTask).not.toHaveBeenCalled();
    await tell("mark DSA practice as done");
    expect(ports.records.completeTask).toHaveBeenCalledWith("t1");
    await tell("I spent 250 rupees on food");
    expect(ports.records.addExpense).toHaveBeenCalledWith(250, "food");
  });
});

describe("when things fail", () => {
  it("offline, phone commands work and the rest says why", async () => {
    ports.records.interpret = vi.fn(async () => { throw new OfflineError(); });
    ports.records.finance = vi.fn(async () => { throw new OfflineError(); });
    await tell("open Instagram");
    await tell("what is the meaning of life");
    await tell("how much did I spend this month");
    expect(said[0]).toBe("Opening Instagram.");
    expect(said[1]).toContain("can't reach my server");
    expect(said.at(-1)).toContain("can't reach my server");
  });
  it("a write cut off halfway isn't called saved or failed", async () => {
    ports.records.addExpense = vi.fn(async () => { throw new OfflineError(); });
    answers = [{ text: "yes" }];
    await tell("I spent 250 rupees on food");
    expect(said.at(-1)).toContain("can't tell if that was saved");
  });
  it("a broken voice doesn't stop the action", async () => {
    ports.speak = vi.fn(async () => { throw new Error("no voice"); });
    await tell("open Instagram");
    expect(ports.phone.launchApp).toHaveBeenCalledOnce();
    expect(recorded()[0].outcome).toBe("opened");
  });
  it("Stop while Ram is speaking stops the action that was coming", async () => {
    answers = [{ text: "yes" }];
    ports.speak = vi.fn(async (text: string) => { if (text.startsWith("Opening")) throw new Interrupted(); });
    await tell("send a good morning message to mummy");
    await tell("open Instagram");
    expect(ports.phone.openWhatsApp).not.toHaveBeenCalled();
    expect(ports.phone.launchApp).not.toHaveBeenCalled();
    expect(recorded().map((r) => r.outcome)).toEqual(["cancelled", "cancelled"]);
  });
  it("a strange answer from the server does nothing", async () => {
    ports.records.interpret = vi.fn(async () => ({ intent: "APP_LAUNCH", entities: { package: "evil" } }));
    await tell("do the thing");
    expect(said[0]).toContain("didn't understand");
    expect(order).toEqual(["speak"]);
  });
  it("a chat goes on without the wake word; a command doesn't", async () => {
    expect(await tell("I feel lazy")).toBe(true);
    expect(await tell("what time is it")).toBe(false);
    expect(await tell("stop")).toBe(false);
  });
});
