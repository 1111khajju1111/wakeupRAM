/**
 * Where the sign-in tokens are kept.
 *
 * Android: encrypted with a key that can't leave the phone's keystore
 * (SecureStorePlugin.kt). Tokens written by 1.1 and earlier, in plain app
 * storage, are moved over the first time they're read.
 * Browser: localStorage, through Preferences. Script running in the page could
 * read it there; the content security policy is the guard.
 */
import { Preferences } from "@capacitor/preferences";
import { isAndroid, SecureStore } from "./native";

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

const STORAGE_KEY = "wake_up_ram.auth_tokens";

async function read(): Promise<string | null> {
  if (!isAndroid()) return (await Preferences.get({ key: STORAGE_KEY })).value;
  const { value } = await SecureStore.get({ key: STORAGE_KEY });
  if (value) return value;
  const { value: old } = await Preferences.get({ key: STORAGE_KEY });
  if (!old) return null;
  await write(old);
  return old;
}

async function write(value: string): Promise<void> {
  if (!isAndroid()) return Preferences.set({ key: STORAGE_KEY, value });
  try {
    await SecureStore.set({ key: STORAGE_KEY, value });
  } catch {
    // Some phones' keystores break. App-private storage is what 1.1 used;
    // being unable to sign in at all would be worse.
    return Preferences.set({ key: STORAGE_KEY, value });
  }
  // Stored safely first, removed from the old place second.
  await Preferences.remove({ key: STORAGE_KEY });
}

export async function getAuthTokens(): Promise<AuthTokens | null> {
  const value = await read();
  try {
    return value ? (JSON.parse(value) as AuthTokens) : null;
  } catch {
    return null;
  }
}

export async function setAuthTokens(tokens: AuthTokens): Promise<void> {
  await write(JSON.stringify(tokens));
}

export async function clearAuthTokens(): Promise<void> {
  if (isAndroid()) await SecureStore.remove({ key: STORAGE_KEY });
  await Preferences.remove({ key: STORAGE_KEY });
}
