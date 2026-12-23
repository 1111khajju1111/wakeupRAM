/** Finding the app or person a spoken name means. Everything here stays on
 * the phone. Two good candidates are never resolved by guessing. */
export interface App { id: string; label: string }
export interface PhoneNumber { number: string; label: string }
export interface Contact { id: string; name: string; numbers: PhoneNumber[] }

const plain = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const compact = (text: string) => plain(text).replaceAll(" ", "");

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** 0 = no match. Higher is better; only the best group is kept. */
function score(spoken: string, name: string): number {
  const [s, n] = [compact(spoken), compact(name)];
  if (!s || !n) return 0;
  if (s === n) return 100;
  const words = plain(name).split(" ");
  const said = plain(spoken).split(" ");
  if (said.every((word) => words.includes(word))) return 80;
  if (s.length >= 3 && n.startsWith(s)) return 60;
  const slips = s.length >= 8 ? 2 : s.length >= 4 ? 1 : 0;
  if (slips && distance(s, n) <= slips) return 50;
  if (slips && said.length === 1 && words.some((word) => word.length >= 4 && distance(s, word) <= 1)) return 40;
  return 0;
}

function best<T>(items: T[], rate: (item: T) => number): T[] {
  const rated = items.map((item) => [item, rate(item)] as const).filter(([, points]) => points > 0);
  const top = Math.max(0, ...rated.map(([, points]) => points));
  return rated.filter(([, points]) => points === top).map(([item]) => item);
}

/** What people call an app, against what its icon says. No package names:
 * the phone's own list of installed apps decides. */
const APP_NAMES: Record<string, string[]> = {
  insta: ["instagram"], fb: ["facebook"], "youtube music": ["yt music", "youtube music"], "yt music": ["yt music", "youtube music"],
  yt: ["youtube"], "you tube": ["youtube"], "whats app": ["whatsapp"], maps: ["maps", "google maps"], "google maps": ["maps"],
  mail: ["gmail"], browser: ["chrome"], twitter: ["x"], gallery: ["gallery", "photos"], dialer: ["phone"],
  messages: ["messages"], calculator: ["calculator"], "play store": ["play store", "google play store"], gpay: ["google pay", "gpay"],
  "google pay": ["google pay", "gpay"], "jio saavn": ["jiosaavn"],
};

export function findApps(spoken: string, apps: App[]): App[] {
  const names = [spoken, ...(APP_NAMES[plain(spoken)] ?? [])];
  return best(apps, (app) => Math.max(...names.map((name) => score(name, app.label))));
}

const MUSIC_LABELS = ["yt music", "youtube music", "spotify", "jiosaavn", "gaana", "wynk music", "amazon music", "apple music", "resso", "hungama"];
export const musicApps = (apps: App[]): App[] => apps.filter((app) => MUSIC_LABELS.some((label) => compact(label) === compact(app.label)));

/** The many ways to say the same relative. */
const RELATIVES = [
  ["mummy", "mom", "mum", "mommy", "amma", "mother", "maa", "ma", "అమ్మ", "మమ్మీ"],
  ["daddy", "dad", "papa", "nanna", "father", "naanna", "నాన్న", "డాడీ"],
  ["brother", "bro", "anna", "annayya", "tammudu", "అన్న"],
  ["sister", "sis", "akka", "chelli", "అక్క"],
];

/** `aliases`: nicknames the user taught Ram, spoken name → contact id, or
 * after a restore from the account, the contact's name. */
export function findContacts(spoken: string, contacts: Contact[], aliases: Record<string, string>): Contact[] {
  const taught = contacts.find((contact) => [contact.id, contact.name].includes(aliases[plain(spoken)]));
  if (taught) return [taught];
  const exact = best(contacts, (contact) => score(spoken, contact.name));
  if (exact.length > 0) return exact;
  const family = RELATIVES.find((group) => group.includes(plain(spoken)));
  return family ? best(contacts, (contact) => Math.max(...family.map((name) => (plain(contact.name).split(" ").includes(name) ? 80 : 0)))) : [];
}

/** Which of the offered choices was said: a name, or "the first one". */
export function chooseFrom(spoken: string, labels: string[]): number | null {
  const s = plain(spoken);
  const find = (patterns: RegExp[]) => patterns.findIndex((pattern) => pattern.test(s));
  // "The second one" contains "one", so ordinals are looked for first.
  const ordinal = find([/\b(first|modati)\b/, /\b(second|rendo)\b/, /\b(third|moodo)\b/, /\b(fourth|nalugo)\b/]);
  const place = ordinal >= 0 ? ordinal : find([/^(number )?(one|1|okati)$/, /^(number )?(two|2|rendu)$/, /^(number )?(three|3|moodu)$/, /^(number )?(four|4|nalugu)$/]);
  const named = best(labels.map((label, index) => ({ label, index })), ({ label }) => score(spoken, label));
  if (named.length === 1) return named[0].index;
  return place >= 0 && place < labels.length ? place : null;
}

export const aliasKey = plain;
