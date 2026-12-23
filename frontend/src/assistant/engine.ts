/**
 * One voice command from words to result: understand, check who is asking,
 * ask when something is missing or risky, act, and report what really
 * happened. It reaches the world only through `Ports`, so every path can be
 * tested without a phone.
 */
import { actsAtOnce, checkedCommand, protectionOf, riskOf, type Command, type Entities, type Intent, type Risk, type SettingsPage } from "./intents";
import { aliasKey, chooseFrom, findApps, findContacts, musicApps, type App, type Contact } from "./matching";
import { FAVOURITES, isRepeat, isStop, languageOf, parse, parseAnswer, type SpokenLanguage } from "./parser";
import { repliesFor, type Replies } from "./replies";

export type Source = "wake" | "tap" | "typed";
/** verified and the refusals come from the phone's voice check; "off" when the user disabled it. */
export type SpeakerStatus = "verified" | "unknown" | "replayed" | "too_short" | "not_enrolled" | "off" | "not_checked";

export interface Turn {
  text: string;
  source: Source;
  speaker: SpeakerStatus;
  /** Too many strangers lately: the phone's unlock is needed whatever the score. */
  blocked?: boolean;
  /** The recogniser wasn't sure of the words. */
  unclear?: boolean;
}

export interface Prompt {
  text: string;
  choices?: string[];
  confirm?: boolean;
}

export type Outcome = "done" | "opened" | "failed" | "cancelled" | "refused";
export interface HistoryEntry {
  intent: Intent;
  risk: Risk;
  outcome: Outcome;
  source: Source;
  speaker: "verified" | "unknown" | "not_enrolled" | "replayed" | "device_unlock" | "not_checked";
}

export interface Phone {
  listApps(): Promise<App[]>;
  launchApp(id: string): Promise<void>;
  playMusic(id: string, query: string): Promise<{ started: boolean; known: boolean }>;
  mediaKey(action: "play" | "pause" | "next" | "previous"): Promise<{ before: boolean; playing: boolean }>;
  musicPlaying(): Promise<boolean>;
  setVolume(volume: { percent?: number; direction?: string }): Promise<number>;
  /** Null when the user won't share contacts. Explains first, then asks. */
  contacts(why: string): Promise<Contact[] | null>;
  openWhatsApp(number: string, text: string): Promise<void>;
  call(number: string): Promise<{ calling: boolean }>;
  openRecentCalls(): Promise<void>;
  setAlarm(hour: number, minute: number): Promise<{ confirmed: boolean }>;
  setTimer(seconds: number): Promise<void>;
  openCamera(): Promise<void>;
  navigate(place: string): Promise<void>;
  openSettings(page: SettingsPage): Promise<void>;
}

export interface Records {
  tasks(offset: number): Promise<{ id: string; title: string; done: boolean; mission: boolean }[]>;
  completeTask(id: string): Promise<void>;
  createTask(title: string, offset: number): Promise<void>;
  /** False when the phone isn't allowed to show it. */
  remind(title: string, at: Date): Promise<boolean>;
  habits(): Promise<{ id: string; title: string; done: boolean }[]>;
  completeHabit(id: string): Promise<void>;
  health(): Promise<{ water: number; sleep: number | null; workout: number }>;
  finance(): Promise<{ spent: number; income: number }>;
  addExpense(amount: number, category: string): Promise<void>;
  countdowns(): Promise<{ title: string; target: Date }[]>;
  weather(place?: string): Promise<Parameters<Replies["weather"]>[0] & Parameters<Replies["weatherTomorrow"]>[0]>;
  interpret(text: string): Promise<unknown>;
  converse(text: string, language: SpokenLanguage): Promise<string>;
  record(entry: HistoryEntry): void;
}

export interface Preferences {
  replyLanguage: "auto" | SpokenLanguage;
  musicApp: string | null;
  playlist: string | null;
  weatherPlace: string | null;
  challenge: boolean;
}

export type NicknameKind = "contact" | "app";

export interface Ports {
  /** Null outside the Android app. */
  phone: Phone | null;
  records: Records;
  preferences(): Preferences;
  savePreference(change: { musicApp?: string; playlist?: string; weatherPlace?: string }): Promise<void>;
  /** What the user calls people and apps: nickname → contact id or app name. */
  nicknames(kind: NicknameKind): Promise<Record<string, string>>;
  saveNickname(kind: NicknameKind, nickname: string, target: { id: string; name: string }): Promise<void>;
  /** Resolves when Ram has finished speaking or was interrupted. */
  speak(text: string, language: SpokenLanguage): Promise<void>;
  /** Shows the prompt and waits for a spoken, typed or tapped answer. Null when none came. */
  answer(prompt: Prompt, source: Source): Promise<Turn | null>;
  unlock(title: string): Promise<{ passed: boolean; noScreenLock?: boolean }>;
  now(): Date;
  random(): number;
  show(change: { action?: string; phase?: "processing" | "executing" | "authenticating" }): void;
}

export class PhoneError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.name = "PhoneError";
    this.code = code;
  }
}
/** The server couldn't be reached, as opposed to saying no. */
export class OfflineError extends Error {}

/** Thrown by a port when the user pressed Stop or said "Hey Ram" again.
 * Nothing further may happen, not even a word. */
export class Interrupted extends Error {}

/** Outlives one engine, so "say that again" works in the next talk. */
export interface Memory {
  lastSaid: { text: string; language: SpokenLanguage } | null;
  /** When the phone was last unlocked for Ram, so three questions about money need one unlock. */
  unlockedAt?: number;
}
const UNLOCK_LASTS_MS = 5 * 60_000;

/** Ends a command early. `said` is null when the user just wants quiet. */
class Stop extends Error {
  outcome: Outcome;
  said: string | null;
  constructor(outcome: Outcome, said: string | null) {
    super(outcome);
    this.outcome = outcome;
    this.said = said;
  }
}

interface Context {
  turn: Turn;
  language: SpokenLanguage;
  say: Replies;
  /** How the speaker was accepted, for the history. */
  speaker: HistoryEntry["speaker"];
  trusted: boolean;
}

/** What to say at the end, and whether the conversation goes on. */
interface Result { outcome: Outcome; say?: string; continues?: boolean }

const NEEDS_PHONE: Intent[] = [
  "APP_LAUNCH", "MUSIC_PLAY", "MUSIC_PAUSE", "MUSIC_RESUME", "MUSIC_NEXT", "MUSIC_PREVIOUS", "MUSIC_STATUS", "VOLUME_SET",
  "MESSAGE_CREATE", "MESSAGE_SEND", "CONTACT_LOOKUP", "CALL_INITIATE", "ALARM_CREATE", "TIMER_CREATE", "NAVIGATION", "CAMERA_OPEN", "SETTINGS_OPEN",
];

export class AssistantEngine {
  private ports: Ports;
  private memory: Memory;

  constructor(ports: Ports, memory: Memory = { lastSaid: null }) {
    this.ports = ports;
    this.memory = memory;
  }

  /** True when Ram expects the talk to go on without another "Hey Ram". */
  async handle(turn: Turn): Promise<boolean> {
    const preferred = this.ports.preferences().replyLanguage;
    const language = preferred === "auto" ? languageOf(turn.text) : preferred;
    const context: Context = { turn, language, say: repliesFor(language), speaker: historySpeaker(turn), trusted: false };

    if (isStop(turn.text)) return false;
    if (isRepeat(turn.text)) {
      // What was said last may have been private.
      await this.trust(context).then(
        () => this.say(this.memory.lastSaid?.text ?? context.say.nothingToRepeat, this.memory.lastSaid?.language ?? language, false),
        (stop: unknown) => (stop instanceof Stop && stop.said ? this.say(stop.said, language, false) : undefined),
      );
      return false;
    }

    let command: Command = { intent: "UNKNOWN", entities: {} };
    let result: Result;
    try {
      this.ports.show({ phase: "processing" });
      command = await this.understand(turn.text);
      this.ports.show({ action: command.intent });
      if (NEEDS_PHONE.includes(command.intent) && !this.ports.phone) result = { outcome: "failed", say: context.say.phoneOnly };
      else {
        const protection = protectionOf(command.intent);
        if (protection !== "none") await this.trust(context);
        if (protection === "unlock") await this.requireUnlock(context);
        if (turn.unclear && actsAtOnce(command.intent)) await this.confirm(context.say.didYouSay(turn.text), context);
        this.ports.show({ phase: "executing" });
        result = await this.run(command, context);
      }
    } catch (error) {
      result = this.explain(error, command, context);
    }
    this.ports.records.record({
      intent: command.intent, risk: riskOf(command.intent), outcome: result.outcome, source: turn.source, speaker: context.speaker,
    });
    if (result.say) await this.say(result.say, language);
    return result.continues ?? false;
  }

  /** The phone first; the server only for what it can't place. */
  private async understand(text: string): Promise<Command> {
    const local = parse(text, this.ports.now());
    if (local) return local;
    let command: Command;
    try {
      command = checkedCommand(await this.ports.records.interpret(text));
    } catch (error) {
      if (error instanceof OfflineError) throw error;
      return { intent: "GENERAL_CONVERSATION", entities: {} }; // understanding is down; talking may not be
    }
    return command;
  }

  private explain(error: unknown, command: Command, { say }: Context): Result {
    if (error instanceof Interrupted) return { outcome: "cancelled" };
    if (error instanceof Stop) return { outcome: error.outcome, say: error.said ?? undefined };
    if (error instanceof OfflineError) {
      const writes = ["TASK_CREATE", "TASK_COMPLETE", "HABIT_COMPLETE", "EXPENSE_CREATE"].includes(command.intent);
      return { outcome: "failed", say: writes ? say.uncertain : say.offline };
    }
    return { outcome: "failed", say: say.failed };
  }

  private async say(text: string, language: SpokenLanguage, remember = true): Promise<void> {
    if (remember) this.memory.lastSaid = { text, language };
    // A voice that fails must not undo an action that worked: the text is on screen.
    // But Stop means stop: the action after these words must not run.
    await this.ports.speak(text, language).catch((error: unknown) => {
      if (error instanceof Interrupted) throw error;
    });
  }

  // ---- Who is asking ----

  /** Personal commands need a recognised voice. A touch in the unlocked app
   * counts where the voice check is off; hearing "Hey Ram" alone never does. */
  private async trust(context: Context): Promise<void> {
    if (context.trusted) return;
    const { turn, say } = context;
    const checksVoice = turn.speaker !== "off" && turn.speaker !== "not_enrolled";
    const accepted = turn.source === "typed" || (checksVoice ? turn.speaker === "verified" && !turn.blocked : turn.source === "tap");
    if (!accepted) {
      this.memory.unlockedAt = undefined; // someone else may be holding the phone now
      await this.unlock(context, turn.speaker === "replayed" ? say.soundedRecorded : checksVoice ? say.strangerNeedsUnlock : say.needsUnlock);
    }
    context.trusted = true;
  }

  /** The second factor. Typing in the unlocked app already is one: the same
   * person could open the Money screen by hand. */
  private async requireUnlock(context: Context): Promise<void> {
    const { unlockedAt } = this.memory;
    const recent = unlockedAt !== undefined && this.ports.now().getTime() - unlockedAt < UNLOCK_LASTS_MS;
    if (context.turn.source === "typed" || context.speaker === "device_unlock" || recent) return;
    await this.unlock(context, context.say.needsUnlock);
  }

  private async unlock(context: Context, why: string): Promise<void> {
    this.ports.show({ phase: "authenticating" });
    await this.say(why, context.language, false);
    const result = await this.ports.unlock(why);
    if (!result.passed) throw new Stop("refused", result.noScreenLock ? context.say.noScreenLock : context.say.refused);
    context.speaker = "device_unlock";
    this.memory.unlockedAt = this.ports.now().getTime();
  }

  /** A yes counts only from someone who could have given the command. */
  private mayAnswer(answer: Turn, context: Context): boolean {
    if (answer.source === "typed" || context.speaker === "device_unlock") return true;
    if (answer.speaker === "verified") return !answer.blocked;
    // "Yes" is often too short to recognise; then a button or the unlock decides.
    return (answer.speaker === "off" || answer.speaker === "not_enrolled") && context.turn.source !== "wake";
  }

  // ---- Asking ----

  private async ask(prompt: Prompt, context: Context): Promise<Turn> {
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.say(prompt.text, context.language);
      const answer = await this.ports.answer(prompt, context.turn.source);
      if (!answer) throw new Stop("cancelled", context.say.cancelled);
      if (isStop(answer.text)) throw new Stop("cancelled", context.say.cancelled);
      if (answer.text.trim() && !isRepeat(answer.text)) return answer;
    }
    throw new Stop("cancelled", context.say.cancelled);
  }

  private async confirm(text: string, context: Context, strict = false): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const answer = await this.ask({ text, confirm: true }, context);
      const meaning = parseAnswer(answer.text);
      if (meaning === "yes" && answer.unclear) continue; // a yes must be plain
      if (meaning === "no") throw new Stop("cancelled", context.say.cancelled);
      if (meaning !== "yes") continue;
      if (strict && !this.mayAnswer(answer, context)) await this.unlock(context, context.say.strangerNeedsUnlock);
      if (strict && this.ports.preferences().challenge && answer.source !== "typed" && context.speaker !== "device_unlock") await this.challenge(context);
      return;
    }
    throw new Stop("cancelled", context.say.cancelled);
  }

  /** A recording of the owner can say "yes", but not digits chosen just now. */
  private async challenge(context: Context): Promise<void> {
    const digits = Array.from({ length: 4 }, () => Math.floor(this.ports.random() * 10)).join(" ");
    await this.say(context.say.challenge(digits), context.language, false);
    const answer = await this.ports.answer({ text: context.say.challenge(digits) }, context.turn.source);
    const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    const heard = WORDS.reduce((text, word, digit) => text.replaceAll(word, String(digit)), answer?.text.toLowerCase() ?? "").replace(/\D/g, "");
    const passed = answer && heard === digits.replaceAll(" ", "") && answer.speaker === "verified" && !answer.blocked;
    if (!passed) await this.unlock(context, context.say.needsUnlock);
  }

  private async choose<T>(items: T[], label: (item: T) => string, text: (labels: string[]) => string, context: Context): Promise<T> {
    if (items.length === 1) return items[0];
    const shown = items.slice(0, 4);
    const labels = shown.map(label);
    for (let attempt = 0; attempt < 2; attempt++) {
      const answer = await this.ask({ text: text(labels), choices: labels }, context);
      const index = chooseFrom(answer.text, labels);
      if (index !== null) return shown[index];
    }
    throw new Stop("cancelled", context.say.cancelled);
  }

  /** Asks for something the command left out. */
  private async missing(question: string, context: Context): Promise<string> {
    return (await this.ask({ text: question }, context)).text.trim().replace(/[.?!]+$/, "");
  }

  // ---- Doing ----

  private async run({ intent, entities }: Command, context: Context): Promise<Result> {
    const { say } = context;
    const { records } = this.ports;
    const now = this.ports.now();
    const offset = entities.day_offset ?? 0;
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);

    switch (intent) {
      case "TIME_QUERY": return { outcome: "done", say: say.time(now) };
      case "DATE_QUERY": return { outcome: "done", say: say.date(day, offset) };
      case "DAY_QUERY": return { outcome: "done", say: say.day(day, offset) };
      case "WEATHER_QUERY": return this.weather(entities, context);
      case "APP_LAUNCH": return this.launch(entities, context);
      case "MUSIC_PLAY": return this.play(entities, context);
      case "MUSIC_PAUSE": case "MUSIC_RESUME": case "MUSIC_NEXT": case "MUSIC_PREVIOUS": case "MUSIC_STATUS":
        return this.musicControl(intent, context);
      case "VOLUME_SET":
        return { outcome: "done", say: say.volume(await this.phone.setVolume({ percent: entities.percent, direction: entities.direction })) };
      case "MESSAGE_CREATE": case "MESSAGE_SEND": return this.message(entities, context);
      case "CALL_INITIATE": return this.call(entities, context);
      case "CONTACT_LOOKUP": {
        const contact = await this.contact(entities.contact ?? (await this.missing(say.whoTo, context)), context);
        if (contact.numbers.length === 0) return { outcome: "failed", say: say.noNumber(contact.name) };
        return { outcome: "done", say: say.contactIs(contact.name, contact.numbers[0].number.replace(/(\d)/g, "$1 ").trim()) };
      }
      case "ALARM_CREATE": return this.alarm(entities, context);
      case "TIMER_CREATE": {
        let seconds = entities.seconds;
        if (!seconds) seconds = parse(`timer ${await this.missing(say.timerHow, context)}`, now)?.entities.seconds;
        if (!seconds) return { outcome: "failed", say: say.didntCatch };
        await this.say(say.timerAsked(seconds), context.language);
        return this.hand(() => this.phone.setTimer(seconds), say.noClock);
      }
      case "NAVIGATION": {
        const place = entities.place ?? (await this.missing(say.whereTo, context));
        await this.confirm(say.confirmNavigation(place), context);
        await this.say(say.openingMap(place), context.language);
        return this.hand(() => this.phone.navigate(place), say.failed);
      }
      case "CAMERA_OPEN":
        await this.say(say.openingCamera, context.language);
        return this.hand(() => this.phone.openCamera(), say.failed);
      case "SETTINGS_OPEN": {
        const page = entities.setting;
        if (!page) return { outcome: "failed", say: say.notUnderstood };
        await this.say(say.openingSettings, context.language);
        return this.hand(() => this.phone.openSettings(page), say.failed);
      }
      case "TASK_LOOKUP": {
        const tasks = (await records.tasks(offset)).filter((task) => !task.done);
        return { outcome: "done", say: say.tasks(tasks.find((task) => task.mission)?.title ?? null, tasks.map((task) => task.title), offset) };
      }
      case "TASK_CREATE": {
        const title = entities.title ?? (await this.missing(say.whatTitle, context));
        await this.confirm(say.confirmTaskNew(title, offset), context);
        await records.createTask(title, offset);
        return { outcome: "done", say: say.saved };
      }
      case "REMINDER_CREATE": return this.remind(entities, context);
      case "TASK_COMPLETE": case "HABIT_COMPLETE": return this.complete(intent, entities, context);
      case "HABIT_LOOKUP": {
        const habits = await records.habits();
        return { outcome: "done", say: say.habits(habits.filter((h) => h.done).map((h) => h.title), habits.filter((h) => !h.done).map((h) => h.title)) };
      }
      case "HEALTH_LOOKUP": return { outcome: "done", say: say.health(await records.health()) };
      case "FINANCE_LOOKUP": {
        const { spent, income } = await records.finance();
        return { outcome: "done", say: say.finance(spent, income) };
      }
      case "EXPENSE_CREATE": {
        const amount = entities.amount ?? Number((await this.missing(say.howMuch, context)).replace(/[^\d.]/g, ""));
        if (!(amount > 0)) return { outcome: "failed", say: say.didntCatch };
        const category = entities.category ?? say.other;
        await this.confirm(say.confirmExpense(amount, category), context);
        await records.addExpense(amount, category);
        return { outcome: "done", say: say.saved };
      }
      case "COUNTDOWN_LOOKUP": return this.countdown(entities, context);
      case "GENERAL_CONVERSATION":
        return { outcome: "done", say: await records.converse(context.turn.text, context.language), continues: true };
      case "UNKNOWN": return { outcome: "failed", say: say.notUnderstood, continues: true };
    }
  }

  private get phone(): Phone {
    if (!this.ports.phone) throw new PhoneError("NOT_ANDROID");
    return this.ports.phone;
  }

  /** Hands over to another app after Ram has said so: once it opens, this
   * screen is gone. Silent on success, because "opened" is all that's known. */
  private async hand(action: () => Promise<unknown>, problem: string): Promise<Result> {
    try {
      await action();
      return { outcome: "opened" };
    } catch (error) {
      if (error instanceof Interrupted) throw error;
      return { outcome: "failed", say: problem };
    }
  }

  private async launch(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    const name = entities.app ?? (await this.missing(say.whichApp, context));
    const app = await this.app(name, await this.phone.listApps(), context);
    await this.say(say.opening(app.label), context.language);
    return this.hand(() => this.phone.launchApp(app.id), say.failed);
  }

  private async play(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    let query = entities.query ?? (await this.missing(say.whatToPlay, context));
    if (query === FAVOURITES) {
      query = this.ports.preferences().playlist ?? "";
      if (!query) {
        query = await this.missing(say.whichPlaylist, context);
        await this.ports.savePreference({ playlist: query }).catch(() => undefined);
      }
    }
    const apps = await this.phone.listApps();
    let app: App;
    if (entities.app) {
      app = await this.app(entities.app, apps, context);
    } else {
      const preferred = this.ports.preferences().musicApp;
      const candidates = (preferred ? findApps(preferred, apps) : []).slice(0, 1);
      const installed = candidates.length > 0 ? candidates : musicApps(apps);
      if (installed.length === 0) return { outcome: "failed", say: say.noMusicApp };
      app = await this.choose(installed, (a) => a.label, say.whichMusicApp, context);
      if (installed.length > 1) await this.ports.savePreference({ musicApp: app.label }).catch(() => undefined);
    }
    await this.say(say.askingFor(query, app.label), context.language);
    try {
      const { started, known } = await this.phone.playMusic(app.id, query);
      if (started) return { outcome: "done" }; // the music speaks for itself
      return { outcome: "opened", say: known ? say.musicDidntStart(app.label) : undefined };
    } catch {
      await this.say(say.musicUnsupported(app.label), context.language);
      return this.hand(() => this.phone.launchApp(app.id), say.failed);
    }
  }

  /** Finds the app meant, and remembers what the user calls it if he had to ask. */
  private async app(spoken: string, apps: App[], context: Context): Promise<App> {
    const { say } = context;
    const taught = (await this.ports.nicknames("app"))[aliasKey(spoken)];
    const known = taught && apps.find((app) => app.label === taught);
    if (known) return known;
    let found = findApps(spoken, apps);
    if (found.length === 0) {
      const other = await this.missing(say.appMissingAsk(spoken), context);
      if (parseAnswer(other) === "no") throw new Stop("cancelled", say.cancelled);
      found = findApps(other, apps);
      if (found.length === 0) throw new Stop("failed", say.appMissing(other));
      const app = await this.choose(found, (a) => a.label, say.which, context);
      await this.ports.saveNickname("app", aliasKey(spoken), { id: app.id, name: app.label }).catch(() => undefined);
      return app;
    }
    return this.choose(found, (a) => a.label, say.which, context);
  }

  private async musicControl(intent: Intent, { say }: Context): Promise<Result> {
    if (intent === "MUSIC_STATUS") return { outcome: "done", say: (await this.phone.musicPlaying()) ? say.somethingPlaying : say.nothingPlaying };
    if (intent === "MUSIC_PAUSE") {
      const { before, playing } = await this.phone.mediaKey("pause");
      if (!before) return { outcome: "failed", say: say.nothingPlaying };
      return playing ? { outcome: "failed", say: say.musicIgnored } : { outcome: "done", say: say.paused };
    }
    const action = intent === "MUSIC_RESUME" ? "play" : intent === "MUSIC_NEXT" ? "next" : "previous";
    const { playing } = await this.phone.mediaKey(action);
    if (!playing) return { outcome: "failed", say: say.musicIgnored };
    return { outcome: "done" };
  }

  private async weather(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    let place = entities.place;
    if (!place && !this.ports.preferences().weatherPlace) {
      place = await this.missing(say.weatherPlace, context);
      await this.ports.savePreference({ weatherPlace: place }).catch(() => undefined);
    }
    try {
      const weather = await this.ports.records.weather(place);
      return { outcome: "done", say: entities.day_offset === 1 ? say.weatherTomorrow(weather) : say.weather(weather) };
    } catch (error) {
      if (error instanceof PhoneError && error.code === "NOT_FOUND") return { outcome: "failed", say: say.placeMissing };
      throw error;
    }
  }

  private async alarm(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    let { hour, minute } = entities;
    if (hour === undefined) ({ hour, minute } = parse(`alarm at ${await this.missing(say.alarmWhen, context)}`, this.ports.now())?.entities ?? {});
    if (hour === undefined) return { outcome: "failed", say: say.didntCatch };
    try {
      const { confirmed } = await this.phone.setAlarm(hour, minute ?? 0);
      return { outcome: confirmed ? "done" : "opened", say: say.alarmAsked(hour, minute ?? 0, confirmed) };
    } catch {
      return { outcome: "failed", say: say.noClock };
    }
  }

  // ---- People ----

  private async contact(spoken: string, context: Context): Promise<Contact> {
    const { say } = context;
    const contacts = await this.phone.contacts(say.contactsWhy);
    if (!contacts) throw new Stop("failed", say.noContacts);
    const found = findContacts(spoken, contacts, await this.ports.nicknames("contact"));
    if (found.length === 0) throw new Stop("failed", say.contactMissing(spoken));
    const label = (c: Contact) => (found.filter((other) => other.name === c.name).length > 1 ? `${c.name} ${lastDigits(c.numbers[0]?.number)}` : c.name);
    const contact = await this.choose(found, label, say.which, context);
    if (found.length > 1) await this.ports.saveNickname("contact", aliasKey(spoken), contact).catch(() => undefined); // next time, no question
    return contact;
  }

  private async number(contact: Contact, context: Context): Promise<string> {
    if (contact.numbers.length === 0) throw new Stop("failed", context.say.noNumber(contact.name));
    return (await this.choose(contact.numbers, (n) => `${n.label} ${lastDigits(n.number)}`, context.say.which, context)).number;
  }

  private async message(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    const contact = await this.contact(entities.contact ?? (await this.missing(say.whoTo, context)), context);
    const number = await this.number(contact, context);
    const text = entities.message ?? (await this.missing(say.whatMessage(contact.name), context));
    await this.confirm(say.confirmMessage(contact.name, lastDigits(number), text), context, true);
    await this.say(say.messageReady(contact.name), context.language);
    try {
      await this.phone.openWhatsApp(number, text);
      return { outcome: "opened" }; // never "sent": only the user can send it
    } catch (error) {
      const code = error instanceof PhoneError ? error.code : "";
      return { outcome: "failed", say: code === "NOT_INSTALLED" ? say.whatsappMissing : code === "BAD_NUMBER" ? say.badNumber(contact.name) : say.failed };
    }
  }

  private async call(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    if (entities.contact === "recent calls") {
      await this.say(say.recentCalls, context.language);
      return this.hand(() => this.phone.openRecentCalls(), say.failed);
    }
    const contact = await this.contact(entities.contact ?? (await this.missing(say.whoToCall, context)), context);
    const number = await this.number(contact, context);
    await this.confirm(say.confirmCall(contact.name, lastDigits(number)), context, true);
    try {
      const { calling } = await this.phone.call(number);
      return { outcome: "opened", say: calling ? undefined : say.dialler(contact.name) };
    } catch {
      return { outcome: "failed", say: say.failed };
    }
  }

  // ---- The user's records ----

  private async remind(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    const now = this.ports.now();
    const title = entities.title ?? (await this.missing(say.remindWhat, context));
    let { seconds, hour, minute, day_offset: offset = 0 } = entities;
    if (seconds === undefined && hour === undefined) {
      const when = await this.missing(say.remindWhen, context);
      const answer = parse(`remind me x ${/^(in|at|after)\b/i.test(when) || /^\D*$/.test(when) ? when : `at ${when}`}`, now)?.entities ?? {};
      ({ seconds, hour, minute } = answer);
      offset = answer.day_offset || offset;
      if (seconds === undefined && hour === undefined) return { outcome: "failed", say: say.didntCatch };
    }
    let at: Date;
    if (seconds !== undefined) at = new Date(now.getTime() + seconds * 1000);
    else {
      at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute ?? 0);
      if (at <= now) at.setDate(at.getDate() + 1); // "at 6" said at 8 means tomorrow
    }
    await this.confirm(say.confirmReminder(title, at, now), context);
    const allowed = await this.ports.records.remind(title, at);
    return { outcome: "done", say: allowed ? say.reminderSet : say.reminderSilent };
  }

  private async complete(intent: Intent, entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    const { records } = this.ports;
    const isTask = intent === "TASK_COMPLETE";
    const title = entities.title ?? (await this.missing(say.whatTitle, context));
    const open = (isTask ? await records.tasks(0) : await records.habits()).filter((item) => !item.done);
    const found = findApps(title, open.map((item) => ({ id: item.id, label: item.title })));
    if (found.length === 0) return { outcome: "failed", say: say.notFound(title) };
    const item = await this.choose(found, (f) => f.label, say.which, context);
    await this.confirm(say.confirmTaskDone(item.label), context);
    await (isTask ? records.completeTask(item.id) : records.completeHabit(item.id));
    return { outcome: "done", say: say.done };
  }

  private async countdown(entities: Entities, context: Context): Promise<Result> {
    const { say } = context;
    const now = this.ports.now();
    const coming = (await this.ports.records.countdowns()).filter((c) => c.target >= now).sort((a, b) => +a.target - +b.target);
    const wanted = entities.title;
    const found = wanted ? findApps(wanted, coming.map((c, i) => ({ id: String(i), label: c.title }))).map((f) => coming[Number(f.id)]) : coming;
    if (found.length === 0) return { outcome: "failed", say: say.noCountdown };
    const start = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    return { outcome: "done", say: say.countdown(found[0].title, Math.round((start(found[0].target) - start(now)) / 86_400_000)) };
  }
}

const lastDigits = (number: string | undefined) => (number ?? "").replace(/\D/g, "").slice(-4).split("").join(" ");

function historySpeaker(turn: Turn): HistoryEntry["speaker"] {
  if (turn.source === "typed" || turn.speaker === "off" || turn.speaker === "not_checked") return "not_checked";
  if (turn.speaker === "too_short") return "unknown";
  return turn.speaker;
}
