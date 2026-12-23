import { describe, expect, it } from "vitest";
import { checkedCommand, protectionOf, riskOf } from "./intents";
import { aliasKey, chooseFrom, findApps, findContacts, musicApps, type Contact } from "./matching";
import { FAVOURITES, isRepeat, isStop, languageOf, nextOccurrence, parse, parseAnswer } from "./parser";

const NOW = new Date(2026, 11, 18, 20, 0); // Friday 8 pm
const said = (text: string) => {
  const found = parse(text, NOW);
  return found && [found.intent, found.entities];
};

describe("understanding commands", () => {
  it.each([
    ["Hey Ram, open Instagram.", "APP_LAUNCH", { app: "instagram" }],
    ["Open YouTube Music", "APP_LAUNCH", { app: "youtube music" }],
    ["YouTube Music open cheyyi", "APP_LAUNCH", { app: "youtube music" }],
    ["Instagram open chey", "APP_LAUNCH", { app: "instagram" }],
    ["హే రామ్ ఇన్‌స్టాగ్రామ్ ఓపెన్ చెయ్యి", "APP_LAUNCH", { app: "instagram" }],
    ["open whatsapp", "APP_LAUNCH", { app: "whatsapp" }],
    ["Play Imaginoromasophilia from Scene.", "MUSIC_PLAY", { query: "imaginoromasophilia from scene" }],
    ["play Naatu Naatu on YouTube Music", "MUSIC_PLAY", { query: "naatu naatu", app: "youtube music" }],
    ["Samajavaragamana paata pettu", "MUSIC_PLAY", { query: "samajavaragamana" }],
    ["spotify lo blinding lights play cheyyi", "MUSIC_PLAY", { query: "blinding lights", app: "spotify" }],
    ["play some music", "MUSIC_PLAY", { query: "some music" }],
    ["play music", "MUSIC_RESUME", {}],
    ["pause the music", "MUSIC_PAUSE", {}],
    ["పాట ఆపు", "MUSIC_PAUSE", {}],
    ["resume", "MUSIC_RESUME", {}],
    ["next song", "MUSIC_NEXT", {}],
    ["volume 40 percent", "VOLUME_SET", { percent: 40 }],
    ["volume penchu", "VOLUME_SET", { direction: "up" }],
    ["What time is it?", "TIME_QUERY", {}],
    ["What's the time now", "TIME_QUERY", {}],
    ["ippudu time entha?", "TIME_QUERY", {}],
    ["ఇప్పుడు టైమ్ ఎంత?", "TIME_QUERY", {}],
    ["what is today's date", "DATE_QUERY", { day_offset: 0 }],
    ["which day is it tomorrow", "DAY_QUERY", { day_offset: 1 }],
    ["ఈ రోజు ఏం వారం", "DAY_QUERY", { day_offset: 0 }],
    ["how many days until my birthday", "COUNTDOWN_LOOKUP", { title: "birthday" }],
    ["birthday ki inka enni rojulu unnayi", "COUNTDOWN_LOOKUP", { title: "birthday" }],
    ["what's the weather in Vijayawada tomorrow", "WEATHER_QUERY", { day_offset: 1, place: "vijayawada" }],
    ["repu varsham paduthunda", "WEATHER_QUERY", { day_offset: 1 }],
    ["Set an alarm for 5:30 a.m.", "ALARM_CREATE", { hour: 5, minute: 30 }],
    ["wake me up at six", "ALARM_CREATE", { hour: 6, minute: 0 }],
    ["set an alarm for 9", "ALARM_CREATE", { hour: 21, minute: 0 }],
    ["repu udayam 5 gantalaki alarm pettu", "ALARM_CREATE", { hour: 5, minute: 0 }],
    ["alarm at 7 in the evening", "ALARM_CREATE", { hour: 19, minute: 0 }],
    ["set an alarm", "ALARM_CREATE", {}],
    ["set a timer for 10 minutes", "TIMER_CREATE", { seconds: 600 }],
    ["timer for one hour and thirty minutes", "TIMER_CREATE", { seconds: 5400 }],
    ["padi nimishalu timer pettu", "TIMER_CREATE", { seconds: 600 }],
    ["Send a good morning message to Mummy.", "MESSAGE_CREATE", { contact: "mummy", message: "Good morning!" }],
    ["Mummy ki good morning message pampinchu", "MESSAGE_CREATE", { contact: "mummy", message: "Good morning!" }],
    ["మమ్మీకి గుడ్ మార్నింగ్ మెసేజ్ పంపించు", "MESSAGE_CREATE", { contact: "mummy", message: "Good morning!" }],
    ["message Ravi saying I will be late", "MESSAGE_CREATE", { contact: "ravi", message: "I will be late" }],
    ["send a whatsapp message to my brother", "MESSAGE_CREATE", { contact: "brother" }],
    ["Ravi ki nenu late ga vastanu ani message pampu", "MESSAGE_CREATE", { contact: "ravi", message: "Nenu late ga vastanu" }],
    ["call Daddy", "CALL_INITIATE", { contact: "daddy" }],
    ["Daddy ki phone cheyyi", "CALL_INITIATE", { contact: "daddy" }],
    ["what is Ravi's number", "CONTACT_LOOKUP", { contact: "ravi" }],
    ["navigate to Guntur railway station", "NAVIGATION", { place: "guntur railway station" }],
    ["open camera", "CAMERA_OPEN", {}],
    ["turn on Wi-Fi", "SETTINGS_OPEN", { setting: "wifi" }],
    ["what are my tasks for today", "TASK_LOOKUP", { day_offset: 0 }],
    ["ee roju em cheyali", "TASK_LOOKUP", { day_offset: 0 }],
    ["what is my mission today", "TASK_LOOKUP", { day_offset: 0 }],
    ["mark DSA practice as done", "TASK_COMPLETE", { title: "dsa practice" }],
    ["remind me to submit the record tomorrow", "TASK_CREATE", { title: "Submit the record", day_offset: 1 }],
    ["Tell Mummy I'll be home by 7.", "MESSAGE_CREATE", { contact: "mummy", message: "I'll be home by 7" }],
    ["message Ravi saying It's done, thanks!", "MESSAGE_CREATE", { contact: "ravi", message: "It's done, thanks!" }],
    ["send a message to Dad", "MESSAGE_CREATE", { contact: "dad" }],
    ["Play my favourite playlist.", "MUSIC_PLAY", { query: FAVOURITES }],
    ["skip", "MUSIC_NEXT", {}],
    ["remind me to call Ravi at 6 pm", "REMINDER_CREATE", { title: "Call Ravi", hour: 18, minute: 0, day_offset: 0 }],
    ["Remind me at 9 to drink water", "REMINDER_CREATE", { title: "Drink water", hour: 21, minute: 0, day_offset: 0 }],
    ["remind me in 10 minutes to check the oven", "REMINDER_CREATE", { title: "Check the oven", seconds: 600, day_offset: 0 }],
    ["remind me to pay the fees tomorrow at 10:30 am", "REMINDER_CREATE", { title: "Pay the fees", hour: 10, minute: 30, day_offset: 1 }],
    ["set a reminder", "REMINDER_CREATE", { day_offset: 0 }],
    ["show my habits", "HABIT_LOOKUP", {}],
    ["how much water did I drink", "HEALTH_LOOKUP", {}],
    ["how much did I spend this month", "FINANCE_LOOKUP", {}],
    ["I spent 250 rupees on food", "EXPENSE_CREATE", { amount: 250, category: "food" }],
  ])("%s", (text, intent, entities) => {
    expect(said(text)).toEqual([intent, entities]);
  });

  it.each(["I feel lazy today", "why do people procrastinate", "tell me a story about discipline", "", "hey ram", "...", "good morning"])(
    "doesn't guess: %s", (text) => expect(parse(text, NOW)).toBeNull());

  it("drops what was said before the wake word", () => {
    expect(said("so anyway hey Ram what time is it")).toEqual(["TIME_QUERY", {}]);
  });

  it("notices the language", () => {
    expect([languageOf("open Instagram"), languageOf("Instagram open cheyyi"), languageOf("టైమ్ ఎంత")]).toEqual(["en", "mixed", "te"]);
  });

  it("picks the next time an unclear hour comes round", () => {
    expect(nextOccurrence(9, 0, NOW)).toBe(21);
    expect(nextOccurrence(7, 0, NOW)).toBe(7);
    expect(nextOccurrence(12, 0, NOW)).toBe(0);
  });
});

describe("answers", () => {
  it.each([["yes", "yes"], ["Yes, send it.", "yes"], ["avunu", "yes"], ["సరే", "yes"], ["no", "no"], ["yes wait no", "no"], ["don't send", "no"],
    ["వద్దు", "no"], ["say that again", "repeat"], ["mummy", null], ["", null], ["yesterday I went", null],
    ["okay so I was thinking about it and maybe", null]])("%s → %s", (text, answer) => expect(parseAnswer(text)).toBe(answer));
  it("stops and repeats", () => {
    expect(isStop("Stop, Ram.")).toBe(true);
    expect(isStop("stop the music")).toBe(false);
    expect(isRepeat("say that again")).toBe(true);
  });
});

describe("the server's answer is checked again", () => {
  it.each([null, "x", {}, { intent: "RUN", entities: {} }, { intent: "APP_LAUNCH", entities: { package: "x" } },
    { intent: "ALARM_CREATE", entities: { hour: 30 } }, { intent: "EXPENSE_CREATE", entities: { amount: -1 } }])("%j", (raw) =>
    expect(checkedCommand(raw)).toEqual({ intent: "UNKNOWN", entities: {} }));
  it("keeps a good one and ignores empty fields", () =>
    expect(checkedCommand({ intent: "APP_LAUNCH", entities: { app: "Maps", query: null }, missing: [] })).toEqual({ intent: "APP_LAUNCH", entities: { app: "Maps" } }));
  it("knows what is risky and what is private", () => {
    expect([riskOf("MESSAGE_CREATE"), riskOf("EXPENSE_CREATE"), riskOf("TIME_QUERY")]).toEqual(["HIGH", "MEDIUM", "LOW"]);
    expect((["FINANCE_LOOKUP", "EXPENSE_CREATE", "HEALTH_LOOKUP", "MESSAGE_CREATE", "GENERAL_CONVERSATION", "TIME_QUERY"] as const).map(protectionOf))
      .toEqual(["unlock", "unlock", "unlock", "voice", "voice", "none"]);
  });
});

describe("names", () => {
  const apps = ["Instagram", "YouTube", "YT Music", "WhatsApp", "WhatsApp Business", "Spotify", "X", "Maps"].map((label) => ({ id: label, label }));
  const open = (name: string) => findApps(name, apps).map((app) => app.label);
  it("finds apps", () => {
    expect(open("instagram")).toEqual(["Instagram"]);
    expect(open("insta gram")).toEqual(["Instagram"]);
    expect(open("instagrm")).toEqual(["Instagram"]);
    expect(open("youtube")).toEqual(["YouTube"]);
    expect(open("youtube music")).toEqual(["YT Music"]);
    expect(open("whatsapp")).toEqual(["WhatsApp"]);
    expect(open("twitter")).toEqual(["X"]);
    expect(open("netflix")).toEqual([]);
    expect(musicApps(apps).map((app) => app.label)).toEqual(["YT Music", "Spotify"]);
  });

  const person = (name: string): Contact => ({ id: name, name, numbers: [] });
  const people = ["Amma", "Ravi Kumar", "Ravi Teja", "Sravani", "Ma Foi Office", "Kiran"].map(person);
  const who = (name: string, aliases = {}) => findContacts(name, people, aliases).map((contact) => contact.name);
  it("finds people and reports every equal match", () => {
    expect(who("Mummy")).toEqual(["Amma", "Ma Foi Office"]);
    expect(who("ravi")).toEqual(["Ravi Kumar", "Ravi Teja"]);
    expect(who("ravi teja")).toEqual(["Ravi Teja"]);
    expect(who("kiren")).toEqual(["Kiran"]);
    expect(who("suresh")).toEqual([]);
    expect(who("Mummy", { [aliasKey("mummy")]: "Amma" })).toEqual(["Amma"]);
  });
  it("understands a choice", () => {
    const names = ["Ravi Kumar", "Ravi Teja"];
    expect([chooseFrom("Teja", names), chooseFrom("the first one", names), chooseFrom("Ravi", names), chooseFrom("rendu", names), chooseFrom("third", names), chooseFrom("the second one", names), chooseFrom("one of them", names)])
      .toEqual([1, 0, null, 1, null, 1, null]);
  });
});
