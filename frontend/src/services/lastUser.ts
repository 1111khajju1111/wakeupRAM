/** The account last seen signed in on this device, so "Hey Ram, open
 * Instagram" works offline and while a sleeping server wakes up. Removed at
 * sign-out with everything else. */
import { Preferences } from "@capacitor/preferences";
import type { User } from "../types";

const KEY = "wake_up_ram.last_user";

export async function readLastUser(): Promise<User | null> {
  const { value } = await Preferences.get({ key: KEY });
  try {
    return value ? (JSON.parse(value) as User) : null;
  } catch {
    return null;
  }
}

export const writeLastUser = (user: User): Promise<void> => Preferences.set({ key: KEY, value: JSON.stringify(user) });
export const clearLastUser = (): Promise<void> => Preferences.remove({ key: KEY });
