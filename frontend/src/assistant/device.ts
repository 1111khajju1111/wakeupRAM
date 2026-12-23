/** The phone side of the assistant: the two Kotlin plugins and what is kept
 * only on this phone. Safe to call in a browser, where it does nothing. */
import { Preferences } from "@capacitor/preferences";
import { voiceApi } from "../services/domainApi";
import { HeyRam, isAndroid, PhoneActions } from "../services/native";
import { PhoneError, type NicknameKind, type Phone } from "./engine";

/** null: signed out. Stops hands-free listening and detaches the voice profile. */
export async function setVoiceAccount(userId: string | null): Promise<void> {
  if (isAndroid()) await HeyRam.setAccount({ userId }).catch(() => undefined);
}

const nicknameStore = (userId: string) => `wake_up_ram.voice_aliases.${userId}`;

/** What the user calls people and apps. `id` is empty after a restore from the
 * account: a contact's id means nothing on another phone, its name does. */
export type Nicknames = Record<NicknameKind, Record<string, { id: string; name: string }>>;

export async function readNicknames(userId: string): Promise<Nicknames> {
  const { value } = await Preferences.get({ key: nicknameStore(userId) });
  const none: Nicknames = { contact: {}, app: {} };
  try {
    const stored = value ? (JSON.parse(value) as Partial<Nicknames> | Record<string, string>) : none;
    if (typeof stored.contact === "object") return { ...none, ...stored } as Nicknames;
    // 1.1 kept a plain list of nickname → contact id.
    return { ...none, contact: Object.fromEntries(Object.entries(stored as Record<string, string>).map(([nickname, id]) => [nickname, { id, name: "" }])) };
  } catch {
    return none;
  }
}

/** Saves on the phone, and to the account if the user switched backup on. */
export async function writeNicknames(userId: string, nicknames: Nicknames, backup: boolean): Promise<void> {
  await Preferences.set({ key: nicknameStore(userId), value: JSON.stringify(nicknames) });
  if (!backup) return;
  const list = (["contact", "app"] as const).flatMap((kind) =>
    Object.entries(nicknames[kind]).flatMap(([nickname, { name }]) => (name ? [{ kind, nickname, target: name }] : [])));
  await voiceApi.saveNicknames(list).catch(() => undefined); // sent in full again next time
}

/** On a new phone: fills an empty list from the account's copy. */
export async function restoreNicknames(userId: string): Promise<void> {
  const here = await readNicknames(userId);
  if (Object.keys(here.contact).length + Object.keys(here.app).length > 0) return;
  for (const { kind, nickname, target } of await voiceApi.getNicknames()) here[kind][nickname] = { id: "", name: target };
  await writeNicknames(userId, here, false);
}

/** The account was deleted: so are the voice profile and the nicknames. */
export async function forgetVoice(userId: string): Promise<void> {
  if (isAndroid()) await HeyRam.deleteProfile();
  await Preferences.remove({ key: nicknameStore(userId) });
}

export function onWakeWord(handler: () => void): () => void {
  if (!isAndroid()) return () => {};
  const listener = HeyRam.addListener("wake", handler);
  return () => void listener.then((handle) => handle.remove());
}

/** Kotlin's error codes, as errors the engine understands. */
async function native<T>(action: Promise<T>): Promise<T> {
  try {
    return await action;
  } catch (error) {
    throw new PhoneError((error as { code?: string }).code ?? "FAILED");
  }
}

/** `explain` shows why contacts are needed and resolves to the user's choice. */
export function androidPhone(explain: (why: string) => Promise<boolean>): Phone {
  return {
    listApps: async () => (await native(PhoneActions.listApps())).apps,
    launchApp: (id) => native(PhoneActions.launchApp({ id })),
    playMusic: (id, query) => native(PhoneActions.playMusic({ id, query })),
    mediaKey: (action) => native(PhoneActions.mediaKey({ action })),
    musicPlaying: async () => (await native(PhoneActions.musicState())).playing,
    setVolume: async (volume) => (await native(PhoneActions.setVolume(volume))).percent,
    contacts: async (why) => {
      let { contacts } = await PhoneActions.checkPermissions();
      if (contacts !== "granted" && (await explain(why))) ({ contacts } = await PhoneActions.requestPermissions({ permissions: ["contacts"] }));
      return contacts === "granted" ? (await native(PhoneActions.listContacts())).contacts : null;
    },
    openWhatsApp: (number, text) => native(PhoneActions.openWhatsApp({ number, text })),
    call: (number) => native(PhoneActions.call({ number })),
    openRecentCalls: () => native(PhoneActions.openRecentCalls()),
    setAlarm: (hour, minute) => native(PhoneActions.setAlarm({ hour, minute })),
    setTimer: (seconds) => native(PhoneActions.setTimer({ seconds })),
    openCamera: () => native(PhoneActions.openCamera()),
    navigate: (place) => native(PhoneActions.navigate({ place })),
    openSettings: (page) => native(PhoneActions.openSettings({ page })),
  };
}
