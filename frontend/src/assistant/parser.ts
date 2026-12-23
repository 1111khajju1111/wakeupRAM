/**
 * Understands common commands on the phone itself: instantly, offline, and
 * without sending anyone's words anywhere. English, Telugu in either script,
 * and the two mixed. Returns null when unsure; the server is asked then.
 */
import type { Command, Entities, Intent, SettingsPage } from "./intents";

export type SpokenLanguage = "en" | "te" | "mixed";

/** Telugu-script words a recogniser produces for everyday commands, in the
 * spelling the rules below use. Longest first, so phrases win over words. */
const TELUGU: [string, string][] = ([
  ["హే రామ్", "hey ram"], ["హాయ్ రామ్", "hey ram"], ["హేయ్ రామ్", "hey ram"],
  ["ఓపెన్ చేయి", "open cheyyi"], ["ఓపెన్ చెయ్యి", "open cheyyi"], ["ఓపెన్ చెయ్", "open cheyyi"], ["ఓపెన్", "open"], ["తెరువు", "open cheyyi"],
  ["చెయ్యి", "cheyyi"], ["చేయి", "cheyyi"], ["చెయ్", "cheyyi"], ["చేయండి", "cheyyi"], ["చెయ్యండి", "cheyyi"],
  ["ఇప్పుడు", "ippudu"], ["టైం", "time"], ["టైమ్", "time"], ["సమయం", "time"], ["ఎంత", "entha"], ["ఎంతైంది", "entha"], ["ఎంతయింది", "entha"],
  ["ఈ రోజు", "ee roju"], ["ఈరోజు", "ee roju"], ["ఇవాళ", "ee roju"], ["ఇవ్వాళ", "ee roju"], ["రేపు", "repu"], ["నిన్న", "ninna"],
  ["ఏ వారం", "em vaaram"], ["ఏం వారం", "em vaaram"], ["ఏమి వారం", "em vaaram"], ["వారం", "vaaram"], ["తేదీ", "date"], ["తారీఖు", "date"], ["డేట్", "date"],
  ["వాతావరణం", "weather"], ["వెదర్", "weather"], ["వర్షం", "varsham"],
  ["అలారం", "alarm"], ["అలారమ్", "alarm"], ["టైమర్", "timer"], ["పెట్టు", "pettu"], ["సెట్", "set"], ["లేపు", "lepu"],
  ["గంటలకి", "gantalaki"], ["గంటలకు", "gantalaki"], ["గంట", "ganta"], ["గంటలు", "gantalu"], ["నిమిషాలు", "nimishalu"], ["నిమిషాల", "nimishalu"], ["నిమిషం", "nimisham"],
  ["ఉదయం", "morning"], ["పొద్దున్న", "morning"], ["పొద్దున", "morning"], ["సాయంత్రం", "evening"], ["రాత్రి", "night"],
  ["పాటలు", "paatalu"], ["పాట", "paata"], ["ప్లే", "play"], ["వినిపించు", "play cheyyi"], ["ఆపు", "aapu"], ["ఆపేయ్", "aapu"], ["తర్వాత", "tarvata"], ["తరువాత", "tarvata"],
  ["వాల్యూమ్", "volume"], ["సౌండ్", "sound"], ["పెంచు", "penchu"], ["తగ్గించు", "tagginchu"],
  ["గుడ్ మార్నింగ్", "good morning"], ["గుడ్ నైట్", "good night"], ["శుభోదయం", "good morning"],
  ["మెసేజ్", "message"], ["సందేశం", "message"], ["పంపించు", "pampinchu"], ["పంపు", "pampinchu"], ["అని", "ani"], ["వాట్సాప్", "whatsapp"], ["వాట్సప్", "whatsapp"],
  ["కాల్", "call"], ["ఫోన్", "phone"], ["కెమెరా", "camera"], ["ఇన్‌స్టాగ్రామ్", "instagram"], ["ఇన్స్టాగ్రామ్", "instagram"], ["ఇన్స్టాగ్రాం", "instagram"], ["ఇన్‌స్టా", "instagram"],
  ["యూట్యూబ్", "youtube"], ["మ్యూజిక్", "music"], ["స్పాటిఫై", "spotify"], ["మమ్మీ", "mummy"], ["అమ్మ", "amma"], ["నాన్న", "nanna"], ["డాడీ", "daddy"],
  ["పనులు", "tasks"], ["టాస్క్", "task"], ["టాస్క్‌లు", "tasks"], ["మిషన్", "mission"], ["ఏం చేయాలి", "em cheyali"], ["ఏమి చేయాలి", "em cheyali"], ["అలవాట్లు", "habits"],
  ["ఖర్చు", "kharchu"], ["నీళ్ళు", "water"], ["నీళ్లు", "water"], ["నిద్ర", "sleep"], ["ఎన్ని రోజులు", "enni rojulu"],
  ["అవును", "avunu"], ["సరే", "sare"], ["వద్దు", "vaddu"], ["కాదు", "kaadu"], ["లేదు", "ledu"],
] as [string, string][]).sort((a, b) => b[0].length - a[0].length);

const ROMAN_TELUGU =
  /\b(chey+i?|cheyandi|cheyali|cheppu|pettu|pampinchu|pampu|pampandi|entha|enta|ippudu|roju|repu|vaaram|varam|aapu|paata|ki|ku|ani|unnay|unnayi|enni|kharchu|lepu|penchu|tagginchu|avunu|vaddu|sare|naaku|naa|nenu|em|ela|kavali)\b/;

export function languageOf(text: string): SpokenLanguage {
  if (/[\u0C00-\u0C7F]/.test(text)) return "te";
  return ROMAN_TELUGU.test(text.toLowerCase()) ? "mixed" : "en";
}

const SUFFIX_TO = /([\u0C00-\u0C7Fa-z]{2,})(కి|కు)(?=\s|$)/g;

export function normalise(spoken: string): string {
  let text = ` ${spoken.normalize("NFC").toLowerCase()} `;
  for (const [telugu, roman] of TELUGU) text = text.replaceAll(telugu, roman);
  return text
    .replace(SUFFIX_TO, "$1 ki") // మమ్మీకి → mummy ki
    .replace(/[’']s\b/g, " is").replace(/[’']/g, "")
    .replace(/(\d)\.(\d\d)\b(?=\s*(a|p)\s*\.?m)/g, "$1:$2")
    .replace(/\b([ap])\s*\.\s*m\b\.?/g, "$1m")
    .replace(/(?<!\d):|:(?!\d)|[^\p{L}\p{M}\p{N}:.%₹\s]|\.(?!\d)/gu, " ")
    .replace(/\s+/g, " ").trim()
    // Everything up to "Hey Ram": a recording starts a moment before it.
    .replace(/^.{0,40}?\b(hey|hay|hi|he|hello|ok|okay|a)\s+(ram|raam|rahm|rom|rum|ramu|rama|ron|rob)\b\s*/, "")
    .replace(/^(please|ram)\s+/, "").replace(/\s+(please|now)$/, "").trim();
}

const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty five": 45, fifty: 50, sixty: 60, half: 0.5,
  oka: 1, okati: 1, rendu: 2, moodu: 3, nalugu: 4, aidu: 5, aaru: 6, edu: 7, enimidi: 8, tommidi: 9, padi: 10, iravai: 20, muppai: 30,
};
const NUMBER = `(\\d+(?:\\.\\d+)?|${Object.keys(NUMBERS).sort((a, b) => b.length - a.length).join("|")})`;
// "Set an alarm" is not one o'clock.
const HOUR = `(\\d+|${Object.keys(NUMBERS).filter((w) => !["a", "an", "half"].includes(w)).sort((a, b) => b.length - a.length).join("|")})`;
const toNumber = (word: string): number => (/^\d/.test(word) ? Number(word) : NUMBERS[word]);

function duration(text: string): number | undefined {
  let seconds = 0;
  const units: [RegExp, number][] = [
    [new RegExp(`\\b${NUMBER}\\s*(?:an?\\s+)?(?:hours?|hrs?|gantalu|ganta)\\b`), 3600],
    [new RegExp(`\\b${NUMBER}\\s*(?:minutes?|mins?|nimishalu|nimisham|nimishala)\\b`), 60],
    [new RegExp(`\\b${NUMBER}\\s*(?:seconds?|secs?|sekanlu|kshanalu)\\b`), 1],
  ];
  for (const [pattern, size] of units) {
    const match = pattern.exec(text);
    if (match) seconds += toNumber(match[1]) * size;
  }
  return seconds >= 1 && seconds <= 86_400 ? Math.round(seconds) : undefined;
}

/** A clock time. Without am/pm or a part of the day, `sure` is false. */
function clockTime(text: string): { hour: number; minute: number; sure: boolean } | undefined {
  const match =
    new RegExp(`\\b${HOUR}(?::(\\d\\d)| (\\d\\d))?\\s*(am|pm)\\b`).exec(text) ??
    /\b(\d{1,2}):(\d\d)()\b/.exec(text) ??
    new RegExp(`\\b(?:at|for|by)\\s+${HOUR}()()\\b`).exec(text) ??
    new RegExp(`\\b${HOUR}()()\\s*(?:o ?clock|gantalaki|gantalaku|gantala)\\b`).exec(text) ??
    new RegExp(`\\b${HOUR}()()(?= .*\\b(?:alarm|lepu)\\b)`).exec(text);
  if (!match) return undefined;
  let hour = toNumber(match[1]);
  let minute = Number(match[2] || match[3] || 0);
  if (/\bhalf past\b/.test(text)) minute = 30;
  if (!Number.isInteger(hour) || hour > 23 || minute > 59) return undefined;
  const half = match[4] ?? (/\b(morning|udayam|poddunna)\b/.test(text) ? "am" : /\b(evening|night|afternoon|tonight|saayantram|ratri)\b/.test(text) ? "pm" : "");
  if (hour > 12 || hour === 0) return { hour, minute, sure: true };
  if (half === "pm") hour = hour === 12 ? (/\bnight\b/.test(text) && !match[4] ? 0 : 12) : hour + 12;
  else if (half === "am") hour %= 12;
  return { hour, minute, sure: half !== "" };
}

/** "Alarm at 6" means the next six o'clock, and Ram says which one he set. */
export function nextOccurrence(hour: number, minute: number, now: Date): number {
  if (hour > 12 || hour === 0) return hour;
  const minutesAway = (h: number) => (h * 60 + minute - (now.getHours() * 60 + now.getMinutes()) + 1440) % 1440 || 1440;
  const morning = hour % 12;
  return minutesAway(morning) <= minutesAway(morning + 12) ? morning : morning + 12;
}

/** Stands for the playlist named in voice settings. */
export const FAVOURITES = "my favourite playlist";

const dayOffset = (text: string): number => (/\b(tomorrow|repu)\b/.test(text) ? 1 : /\b(yesterday|ninna)\b/.test(text) ? -1 : 0);
const CHEYYI = "(?:chey+i?|cheyi|cheyandi|cheyu|cheyyandi)";
const MUSIC_APPS = "youtube music|yt music|spotify|jio ?saavn|gaana|wynk(?: music)?|amazon music|apple music|youtube|resso|hungama";

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "good morning" → "Good morning!" */
function messageText(text: string): string {
  const clean = text.replace(/\s*\b(message|msg|text|wishes)$/, "").replace(/^(a|an|the)\s+/, "").trim();
  return /^(good (morning|night|evening|afternoon)|happy birthday|hi|hello)$/.test(clean) ? `${capitalised(clean)}!` : capitalised(clean);
}
const person = (text: string) => text.replace(/^(my|naa|maa)\s+/, "").trim();

/** The user's own spelling and punctuation for words found in the normalised
 * text: "ill be home" → "I'll be home". Falls back to the normalised words. */
function asSpoken(fragment: string | undefined, spoken: string): string | undefined {
  if (!fragment) return fragment;
  const originals: string[] = [];
  const plain: string[] = [];
  for (const word of spoken.trim().split(/\s+/)) {
    for (const part of normalise(word).split(" ").filter(Boolean)) {
      plain.push(part);
      originals.push(word);
    }
  }
  const wanted = fragment.split(" ");
  const at = plain.findIndex((_, i) => wanted.every((word, j) => plain[i + j] === word));
  if (at < 0) return fragment;
  return originals.slice(at, at + wanted.length).filter((word, i, all) => i === 0 || word !== all[i - 1]).join(" ").replace(/[,;:]$|(?<![.])\.$/, "");
}

type Rule = (text: string, now: Date, spoken: string) => [Intent, Entities?] | null | undefined;

const RULES: Rule[] = [
  // Time
  (s) => /\b(what time|time (is it|entha|enta|ento|cheppu|now)|(what is|whats|tell me) the time|current time)\b|^(ippudu )?time( entha)?$/.test(s) && !/\b(alarm|timer)\b/.test(s)
    ? ["TIME_QUERY"] : null,
  (s) => {
    const match = /\b(?:how many days|enni rojulu|days (?:left|remaining|until|till|to)|countdown)\b/.exec(s);
    if (!match) return null;
    const title = s.replace(/\b(how many days|are there|are|is|left|remaining|until|till|to|for|in|the|my|countdown|days|enni rojulu|unnayi|unnay|undi|ki|inka|show|what|whats|me|about)\b/g, " ").replace(/\s+/g, " ").trim();
    return ["COUNTDOWN_LOOKUP", title ? { title } : {}];
  },
  (s) => /\b(what|which) day\b|\bem(i)? vaaram\b|\be vaaram\b/.test(s) ? ["DAY_QUERY", { day_offset: dayOffset(s) }] : null,
  (s) => /\b(date|tareekhu)\b/.test(s) && /\b(what|todays?|tomorrows?|ee roju|repu|entha|cheppu|is|the)\b/.test(s) && s.split(" ").length <= 7
    ? ["DATE_QUERY", { day_offset: dayOffset(s) }] : null,
  (s) => {
    if (!/\b(weather|temperature|varsham|vatavaranam|rain(ing)?|climate)\b/.test(s) || /\b(play|paata|song)\b/.test(s)) return null;
    const place = /\b(?:in|at)\s+([\p{L} ]+?)(?:\s+(?:today|tomorrow|now))?$/u.exec(s)?.[1] ?? /^([\p{L}]+) lo weather/u.exec(s)?.[1];
    return ["WEATHER_QUERY", { day_offset: dayOffset(s), ...(place && { place }) }];
  },
  // Alarm and timer
  (s) => {
    if (!/\btimer\b/.test(s)) return null;
    const seconds = duration(s);
    return ["TIMER_CREATE", seconds ? { seconds } : {}];
  },
  (s, now) => {
    if (!/\b(alarm|wake me|lepu)\b/.test(s)) return null;
    const time = clockTime(s);
    if (!time) return ["ALARM_CREATE"];
    return ["ALARM_CREATE", { hour: time.sure ? time.hour : nextOccurrence(time.hour, time.minute, now), minute: time.minute }];
  },
  // Sound
  (s) => {
    if (!/\b(volume|sound|louder|quieter|mute)\b/.test(s) || /\bsettings?\b/.test(s)) return null;
    const percent = /\b(\d{1,3})\s*(?:%|percent)?/.exec(s);
    if (percent && Number(percent[1]) <= 100) return ["VOLUME_SET", { percent: Number(percent[1]) }];
    if (/\bmute\b/.test(s)) return ["VOLUME_SET", { direction: "mute" }];
    if (/\b(up|increase|raise|louder|penchu|more|full)\b/.test(s)) return ["VOLUME_SET", /\bfull\b/.test(s) ? { percent: 100 } : { direction: "up" }];
    if (/\b(down|decrease|lower|reduce|quieter|tagginchu|less)\b/.test(s)) return ["VOLUME_SET", { direction: "down" }];
    return null;
  },
  // Music
  (s) => /^(pause|stop)( (the |this )?(music|song|songs|it|playing|paata))?$|\b(paata|paatalu|music|song) (aapu|pause|stop)\b|^aapu$/.test(s) ? ["MUSIC_PAUSE"] : null,
  (s) => new RegExp(`^(resume|continue|unpause)( (the )?(music|song|playing|it))?$|\\b(music|paata|song) (resume|continue)( ${CHEYYI})?$|^play( (the )?(music|paata|songs?))?( ${CHEYYI})?$`).test(s) ? ["MUSIC_RESUME"] : null,
  (s) => /^(next|skip)( (the |this )?(song|track|one|paata))?$|\b(tarvata|next) (paata|song)\b/.test(s) ? ["MUSIC_NEXT"] : null,
  (s) => /^(previous|last)( (song|track|one|paata))$|^(go back|play the previous song)$/.test(s) ? ["MUSIC_PREVIOUS"] : null,
  (s) => /\b(is|are) (any )?(music|song|anything) playing\b|\bwhat(s| is) playing\b/.test(s) ? ["MUSIC_STATUS"] : null,
  (s) => {
    if (/\bfavou?rite\b.*\b(playlist|songs?|music|paatalu)\b/.test(s) && /\b(play|pettu)\b/.test(s)) return ["MUSIC_PLAY", { query: FAVOURITES }];
    let query = /^(?:can you )?play (.+)$/.exec(s)?.[1] ??
      new RegExp(`^(.+?) (?:paata|song|music|songs|paatalu)? ?(?:play ${CHEYYI}|pettu|play)$`).exec(s)?.[1];
    if (!query || /\b(alarm|timer|message|reminder)\b/.test(query)) return null;
    const on = new RegExp(`\\s*\\b(?:(?:on|in|from|using) (${MUSIC_APPS})|(${MUSIC_APPS}) lo)\\b`).exec(query);
    const app = on?.[1] ?? on?.[2];
    if (on) query = query.replace(on[0], "");
    query = query.replace(/^(the )?(song|songs|paata|music)\s+/, "").replace(new RegExp(` ?${CHEYYI}$`), "").replace(/\s+(song|paata|track)$/, "").trim();
    return query ? ["MUSIC_PLAY", { query, ...(app && { app }) }] : ["MUSIC_RESUME"];
  },
  // Messages. Saying who and what; sending always asks first.
  (s, _now, spoken) => {
    const t = s.replace(/\s*\b(?:on|in|via|through|using) whats ?app\b/, "").replace(/\bwhats ?app lo\b\s*/, "").replace(/\bwhats app\b/g, "whatsapp");
    const make = (who?: string, what?: string): [Intent, Entities] =>
      ["MESSAGE_CREATE", { ...(who && person(who) && { contact: person(who) }), ...(what?.trim() && messageText(what) && { message: messageText(what) === `${capitalised(what.trim())}!` ? messageText(what) : messageText(asSpoken(what.trim(), spoken)!) }) }];
    const ki = new RegExp(`^(.+?) (?:ki|ku) (.*?)\\s*\\b(?:(?:ani )?(?:message|whatsapp|msg)?\\s*(?:pampinchu|pampu|pampandi|cheppu|pettu|${CHEYYI}))$`).exec(t);
    if (ki && /\b(message|whatsapp|msg|pampinchu|pampu|pampandi|ani)\b/.test(t) && !/\b(call|phone)\b/.test(t)) return make(ki[1], ki[2].replace(/\bani\b/, "").trim());
    if (!/\b(send|text|message|whatsapp|tell)\b/.test(t) || /^open\b|\bopen\b/.test(t)) return null;
    let m = /^send (?:a |an )?(.*?)\s*(?:message |whatsapp |text )?to (.+?)(?: (?:saying|that|says) (.+))?$/.exec(t);
    if (m) return make(m[2], m[3] ?? m[1].replace(/\b(message|whatsapp|text)$/, ""));
    m = /^send (.+?) (?:a |an )?(?:message|text|whatsapp)(?: (?:saying|that) (.+))?$/.exec(t);
    if (m) return make(m[1], m[2]);
    m = /^tell (?!me\b)(\S+(?: \S+)?) that (.+)$/.exec(t) ?? /^tell (?!me\b|him\b|her\b|us\b|them\b)((?:my )?\S+) (?!about\b)(\S+ .+)$/.exec(t) ?? /^(?:message|text|whatsapp) (.+?)(?: (?:saying|that) (.+))?$/.exec(t);
    if (m) return make(m[1], m[2]);
    return /^send (a )?(message|whatsapp)/.test(t) ? make() : null;
  },
  // Calls
  (s) => {
    const who = /^(?:make a |please )?(?:call|phone|ring|dial)(?: to)? (.+)$/.exec(s)?.[1] ?? new RegExp(`^(.+?) (?:ki|ku) (?:call|phone) ?(?:${CHEYYI}|pettu)?$`).exec(s)?.[1];
    if (/\b(recent|last|missed) calls?\b/.test(s)) return ["CALL_INITIATE", { contact: "recent calls" }];
    return who ? ["CALL_INITIATE", { contact: person(who) }] : null;
  },
  (s) => {
    const who = /^(?:what is|whats|find|show|tell me) (.+?)(?: is)? (?:phone )?(?:number|contact)$/.exec(s)?.[1];
    return who ? ["CONTACT_LOOKUP", { contact: person(who) }] : null;
  },
  // Places, camera, settings
  (s) => {
    const place = /^(?:navigate|directions?|take me|route|drive|show (?:me )?(?:the )?way|go)(?: me)? to (.+)$/.exec(s)?.[1] ??
      /^(?:show |open )?(.+?) (?:ki|ku) (?:daari|dari|route|way|navigation)\b/.exec(s)?.[1];
    return place ? ["NAVIGATION", { place }] : null;
  },
  (s) => new RegExp(`^(?:open |start )?(?:the )?camera(?: open)?(?: ${CHEYYI})?$|^take a (photo|picture|selfie)$`).test(s) ? ["CAMERA_OPEN"] : null,
  (s) => {
    const page = ([["wifi", /\bwi ?fi\b/], ["bluetooth", /\bblue ?tooth\b/], ["notifications", /\bnotifications?\b/], ["sound", /\bsound\b/], ["battery", /\bbattery\b/], ["display", /\b(display|brightness)\b/]] as [SettingsPage, RegExp][])
      .find(([, pattern]) => pattern.test(s))?.[0];
    return page && /\b(settings?|on|off|open|enable|disable|turn|connect|brightness)\b/.test(s) ? ["SETTINGS_OPEN", { setting: page }] : null;
  },
  // The user's own records
  (s) => {
    const m = /^(?:add|log|record|note)?\s*(?:an? )?(?:expense (?:of )?|i spent |i have spent |spent )(?:rs |rupees |₹)?\s*(\d+(?:\.\d+)?)\s*(?:rs|rupees|rupayalu)?(?: (?:on|for) (.+))?$/.exec(s) ??
      /^(.+?) (?:ki|ku|meeda) (\d+(?:\.\d+)?)\s*(?:rs|rupees|rupayalu)? kharchu (?:ayindi|ayyindi|chesanu|pettanu)$/.exec(s);
    if (!m) return null;
    const [amount, category] = /^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
    return ["EXPENSE_CREATE", { amount: Number(amount), ...(category && { category }) }];
  },
  (s) => /\b(spent|spend|spending|expenses?|budget|kharchu|savings?|income)\b/.test(s) && /\b(how|what|show|my|entha|this|today|cheppu)\b/.test(s) ? ["FINANCE_LOOKUP"] : null,
  (s) => {
    const title = /^(?:mark|set) (?:the |my )?(?:task |habit )?(.+?) (?:as )?(?:done|complete|completed|finished)$/.exec(s)?.[1] ??
      /^(?:complete|finish) (?:the |my )?(?:task |habit )?(.+)$/.exec(s)?.[1] ?? /^(.+?) (?:task )?(?:ayipoyindi|chesesanu|poorthi chesanu|done)$/.exec(s)?.[1];
    if (!title) return null;
    return [/\bhabit\b/.test(s) ? "HABIT_COMPLETE" : "TASK_COMPLETE", { title: title.replace(/ task$/, "") }];
  },
  (s, now, spoken) => {
    const asked = /^(?:remind me|set a reminder|reminder)\b(.*)$/.exec(s)?.[1] ?? new RegExp(`^(.+?) (?:ani )?(?:naaku )?(?:gurtu|remind|reminder) (?:${CHEYYI}|pettu)$`).exec(s)?.[1];
    if (asked === undefined) return null;
    // "in ten minutes", or a clock time and perhaps a day; what's left is the title.
    const within = new RegExp(`\\b(?:in|after) ((?:${NUMBER}\\s*(?:hours?|hrs?|minutes?|mins?|seconds?)\\s*(?:and )?)+)`).exec(asked) ?? /\b((?:\S+) (?:nimishala|gantala)) (?:lo|tarvata)\b/.exec(asked);
    const seconds = within ? duration(within[1].replace("gantala", "gantalu")) : undefined;
    const time = seconds ? undefined : clockTime(asked);
    let title = asked;
    if (within) title = title.replace(within[0], " ");
    if (time) {
      title = title.replace(new RegExp(`\\b(?:at |by |for )?${HOUR}(?::\\d\\d| \\d\\d)?\\s*(?:am|pm|o ?clock|gantalaki|gantalaku)?\\b(?: in the (?:morning|evening|afternoon)| at night)?`), " ")
        .replace(/\b(udayam|poddunna|saayantram|ratri)\b/g, " ");
    }
    title = title.replace(/\b(today|tomorrow|tonight|repu|ee roju)\b/g, " ").replace(/\s+/g, " ").trim().replace(/^(to|that|about|for)\s+/, "").replace(/\s+(at|in|on)$/, "");
    const entities: Entities = { day_offset: dayOffset(asked) };
    if (title) entities.title = capitalised(asSpoken(title, spoken)!);
    if (seconds) entities.seconds = seconds;
    if (time) {
      entities.hour = time.sure || dayOffset(asked) ? time.hour : nextOccurrence(time.hour, time.minute, now);
      entities.minute = time.minute;
    }
    // No time at all: it's something to do that day, which is a task.
    return [title && !seconds && !time ? "TASK_CREATE" : "REMINDER_CREATE", entities];
  },
  (s) => {
    const title = /^(?:add|create|make|new) (?:a |an )?(?:new )?task (?:to |called |named )?(.+)$/.exec(s)?.[1];
    if (!title) return null;
    return ["TASK_CREATE", { title: capitalised(title.replace(/\s+(today|tomorrow|repu|ee roju)$/, "")), day_offset: dayOffset(s) }];
  },
  (s) => /\b(tasks?|mission|to ?dos?|em cheyali)\b|\bwhat (should|do) i (have to )?do (today|tomorrow)\b/.test(s) ? ["TASK_LOOKUP", { day_offset: Math.max(0, dayOffset(s)) }] : null,
  (s) => /\bhabits?\b/.test(s) ? ["HABIT_LOOKUP"] : null,
  (s) => /\b(water|sleep|slept|workout|exercise|calories)\b/.test(s) && /\b(how|what|show|my|entha|did i|status)\b/.test(s) ? ["HEALTH_LOOKUP"] : null,
  // Any app, by name
  (s) => {
    const app = new RegExp(`^(?:can you )?(?:open|launch|start)(?: up)? (?:the |my )?(.+?)(?: app)?(?: ${CHEYYI})?$`).exec(s)?.[1] ??
      new RegExp(`^(.+?)(?: app)? (?:open|launch|start)(?: ${CHEYYI})?$`).exec(s)?.[1];
    return app && app.split(" ").length <= 4 ? ["APP_LAUNCH", { app }] : null;
  },
];

export function parse(spoken: string, now = new Date()): Command | null {
  const text = normalise(spoken);
  if (!text) return null;
  for (const rule of RULES) {
    const found = rule(text, now, spoken);
    if (found) return { intent: found[0], entities: found[1] ?? {} };
  }
  return null;
}

export type Answer = "yes" | "no" | "repeat" | null;

/** An answer to a yes-or-no question. Anything that isn't clearly a yes is
 * never taken as one. */
export function parseAnswer(spoken: string): Answer {
  const s = normalise(spoken);
  if (/\b(no|nope|dont|do not|cancel|stop|never ?mind|vaddu|kaadu|ledu|wrong|wait|not|aapu)\b/.test(s)) return "no";
  if (/\b(repeat|again|malli|what did you say)\b/.test(s)) return "repeat";
  if (s.split(" ").length > 6) return null;
  return /^(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|correct|right|send it|send|go ahead|do it|call|avunu|sare|haa|ha|pampinchu|pampu|cheyyi)\b/.test(s) ? "yes" : null;
}

export const isStop = (spoken: string): boolean => /^(stop|cancel|never ?mind|quiet|shut up|enough|aapu|vaddu|chalu|bye|thats all)( it| ram)?$/.test(normalise(spoken));
export const isRepeat = (spoken: string): boolean => /^(repeat( that)?|say (that|it) again|what did you say|malli cheppu)$/.test(normalise(spoken));
