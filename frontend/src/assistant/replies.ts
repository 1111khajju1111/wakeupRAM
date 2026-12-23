/** What Ram says about phone actions. Short, calm, and never more certain
 * than the facts: "opening" until it's known to be open. Telugu replies keep
 * English words where people do. */
import type { SpokenLanguage } from "./parser";

type Line = (en: string, te: string) => string;

const clock = (hour: number, minute: number, te: boolean) =>
  new Date(2000, 0, 1, hour, minute).toLocaleTimeString(te ? "te-IN" : "en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

export function repliesFor(language: SpokenLanguage) {
  const te = language !== "en";
  const say: Line = (en, telugu) => (te ? telugu : en);
  const locale = te ? "te-IN" : "en-IN";
  const money = (amount: number) => `₹${Math.round(amount).toLocaleString("en-IN")}`;
  const when = (offset: number) => (offset === 1 ? say("Tomorrow", "రేపు") : offset === -1 ? say("Yesterday", "నిన్న") : say("Today", "ఈ రోజు"));
  const list = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${say("and", "మరియు")} ${items.at(-1)}`;
  const WEATHER: Record<string, string> = {
    clear: say("clear", "ఆకాశం నిర్మలం"), partly_cloudy: say("partly cloudy", "కొద్దిగా మేఘాలు"), cloudy: say("cloudy", "మేఘావృతం"),
    fog: say("foggy", "పొగమంచు"), rain: say("raining", "వర్షం"), thunderstorm: say("thunderstorms", "ఉరుములతో వర్షం"), snow: say("snowing", "మంచు"),
    unknown: say("mixed", "మారుతూ ఉంది"),
  };

  return {
    listening: say("Yes. I'm listening.", "చెప్పు. వింటున్నాను."),
    didntCatch: say("I didn't catch that.", "సరిగ్గా వినిపించలేదు."),
    cancelled: say("Cancelled.", "ఆపేశాను."),
    notUnderstood: say("I didn't understand that. Say it another way.", "అర్థం కాలేదు. ఇంకోలా చెప్పు."),
    offline: say("I can't reach my server. I can still open apps, control music, set alarms and tell the time.",
      "సర్వర్ అందడం లేదు. అయినా apps తెరవగలను, music, alarm, time చూసుకోగలను."),
    failed: say("That didn't work. Nothing was changed.", "అది కుదరలేదు. ఏమీ మారలేదు."),
    uncertain: say("The connection dropped, so I can't tell if that was saved. Check before you repeat it.",
      "Connection పోయింది, save అయ్యిందో లేదో తెలియదు. మళ్ళీ చెప్పే ముందు చూడు."),
    phoneOnly: say("That needs the Android app.", "దీనికి Android app కావాలి."),
    nothingToRepeat: say("I haven't said anything yet.", "ఇంకా ఏమీ చెప్పలేదు."),

    // Who is speaking
    strangerNeedsUnlock: say("I don't recognise this voice. Unlock with your phone to continue.", "ఈ గొంతు గుర్తుపట్టలేదు. కొనసాగించడానికి ఫోన్‌తో unlock చెయ్యి."),
    soundedRecorded: say("That matches something said before, like a recording. Unlock with your phone to continue.",
      "అది ముందు అన్న మాటల రికార్డింగ్‌లా వినిపించింది. కొనసాగించడానికి ఫోన్‌తో unlock చెయ్యి."),
    needsUnlock: say("That's private. Unlock with your phone to continue.", "అది వ్యక్తిగతం. కొనసాగించడానికి ఫోన్‌తో unlock చెయ్యి."),
    refused: say("Then I can't do that.", "అయితే అది చెయ్యలేను."),
    noScreenLock: say("Your phone has no screen lock, so I can't confirm it's you. Use the app instead.",
      "ఫోన్‌కి screen lock లేదు, కాబట్టి నువ్వేనని నిర్ధారించలేను. App లో చెయ్యి."),
    challenge: (digits: string) => say(`To confirm it's you, say: ${digits}.`, `నువ్వేనని నిర్ధారించడానికి చెప్పు: ${digits}.`),

    // Apps
    opening: (app: string) => say(`Opening ${app}.`, `${app} తెరుస్తున్నాను.`),
    appMissingAsk: (app: string) => say(`I can't find ${app} on this phone. Which app is it?`, `ఈ ఫోన్‌లో ${app} కనిపించలేదు. అది ఏ app?`),
    didYouSay: (text: string) => say(`I heard “${text}”. Is that right?`, `“${text}” అని వినిపించింది. అంతేనా?`),
    appMissing: (app: string) => say(`I can't find ${app} on this phone.`, `ఈ ఫోన్‌లో ${app} కనిపించలేదు.`),
    which: (names: string[]) => say(`Which one: ${names.join(", or ")}?`, `ఏది: ${names.join(", లేదా ")}?`),
    whichApp: say("Which app?", "ఏ app?"),

    // Music
    askingFor: (query: string, app: string) => say(`Asking ${app} for ${query}.`, `${app} లో ${query} అడుగుతున్నాను.`),
    musicDidntStart: (app: string) => say(`${app} opened, but nothing started playing. Pick the song there.`, `${app} తెరుచుకుంది కానీ ఏమీ play కాలేదు. అక్కడ పాట ఎంచుకో.`),
    musicNotKnown: (app: string) => say(`I passed it to ${app}. Something was already playing, so I can't tell if it changed.`,
      `${app} కి చెప్పాను. ముందే ఏదో play అవుతోంది, కాబట్టి మారిందో లేదో తెలియదు.`),
    musicUnsupported: (app: string) => say(`${app} can't be asked for a song. I'll open it instead.`, `${app} ని పాట అడగడం కుదరదు. App తెరుస్తాను.`),
    noMusicApp: say("I can't find a music app on this phone.", "ఈ ఫోన్‌లో music app కనిపించలేదు."),
    whichMusicApp: (names: string[]) => say(`Which music app should I use: ${names.join(", or ")}?`, `ఏ music app వాడాలి: ${names.join(", లేదా ")}?`),
    paused: say("Paused.", "ఆపాను."),
    playing: say("Playing.", "Play అవుతోంది."),
    nothingPlaying: say("Nothing is playing.", "ఏమీ play అవ్వడం లేదు."),
    somethingPlaying: say("Something is playing. I can't see what.", "ఏదో play అవుతోంది. ఏ పాటో నాకు కనిపించదు."),
    musicIgnored: say("The music app didn't respond.", "Music app స్పందించలేదు."),
    asked: say("Done. I asked the music app.", "సరే. Music app కి చెప్పాను."),
    volume: (percent: number) => say(`Volume ${percent} percent.`, `Volume ${percent} శాతం.`),
    whichPlaylist: say("What is your favourite playlist called? I'll remember it.", "నీకు ఇష్టమైన playlist పేరేంటి? గుర్తుంచుకుంటాను."),
    whatToPlay: say("What should I play?", "ఏం play చెయ్యాలి?"),

    // People
    contactsWhy: say("I need your contacts to find people. They stay on this phone.", "మనుషులను వెతకడానికి contacts కావాలి. అవి ఈ ఫోన్‌లోనే ఉంటాయి."),
    noContacts: say("I can't look people up without contacts.", "Contacts లేకుండా ఎవరినీ వెతకలేను."),
    whoTo: say("Who should it go to?", "ఎవరికి పంపాలి?"),
    whoToCall: say("Who should I call?", "ఎవరికి call చెయ్యాలి?"),
    contactMissing: (name: string) => say(`I can't find ${name} in your contacts.`, `Contacts లో ${name} కనిపించలేదు.`),
    noNumber: (name: string) => say(`${name} has no number I can use.`, `${name} కి వాడదగిన నంబర్ లేదు.`),
    whatMessage: (name: string) => say(`What should I tell ${name}?`, `${name} కి ఏం చెప్పాలి?`),
    confirmMessage: (name: string, number: string, message: string) => say(
      `WhatsApp message to ${name}, number ending ${number}: “${message}”. Shall I open it?`,
      `${name} కి, ${number} తో ముగిసే నంబర్‌కి WhatsApp message: “${message}”. తెరవనా?`),
    messageReady: (name: string) => say(`Opening the chat with ${name}. Tap Send there; WhatsApp doesn't let me do it.`,
      `${name} chat తెరుస్తున్నాను. అక్కడ Send నొక్కు; WhatsApp నన్ను పంపనివ్వదు.`),
    whatsappMissing: say("WhatsApp isn't installed on this phone.", "ఈ ఫోన్‌లో WhatsApp లేదు."),
    badNumber: (name: string) => say(`The number saved for ${name} isn't complete. Add the country code.`, `${name} నంబర్ పూర్తిగా లేదు. Country code చేర్చు.`),
    confirmCall: (name: string, number: string) => say(`Call ${name}, number ending ${number}?`, `${name} కి, ${number} తో ముగిసే నంబర్‌కి call చెయ్యనా?`),
    calling: (name: string) => say(`Calling ${name}.`, `${name} కి call చేస్తున్నాను.`),
    dialler: (name: string) => say(`${name}'s number is in the dialler. Tap call.`, `${name} నంబర్ dialler లో ఉంది. Call నొక్కు.`),
    contactIs: (name: string, digits: string) => say(`${name}: ${digits}.`, `${name}: ${digits}.`),
    recentCalls: say("Opening your recent calls.", "Recent calls తెరుస్తున్నాను."),

    // Time
    time: (now: Date) => say(`It's ${clock(now.getHours(), now.getMinutes(), false)}.`, `ఇప్పుడు ${clock(now.getHours(), now.getMinutes(), true)}.`),
    date: (day: Date, offset: number) => `${when(offset)} ${say("is ", "")}${day.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" })}.`,
    day: (day: Date, offset: number) => `${when(offset)} ${say("is ", "")}${day.toLocaleDateString(locale, { weekday: "long" })}.`,
    alarmWhen: say("What time?", "ఎన్ని గంటలకి?"),
    alarmAsked: (hour: number, minute: number, confirmed: boolean) => confirmed
      ? say(`Alarm set for ${clock(hour, minute, false)}.`, `${clock(hour, minute, true)} కి alarm పెట్టాను.`)
      : say(`I asked your clock app for an alarm at ${clock(hour, minute, false)}. Check that it's there.`, `${clock(hour, minute, true)} కి alarm పెట్టమని clock app కి చెప్పాను. ఒకసారి చూసుకో.`),
    timerHow: say("For how long?", "ఎంతసేపు?"),
    timerAsked: (seconds: number) => {
      const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
      const length = [
        h && say(`${h} hour${h > 1 ? "s" : ""}`, `${h} గంట${h > 1 ? "లు" : ""}`),
        m && say(`${m} minute${m > 1 ? "s" : ""}`, `${m} నిమిషా${m > 1 ? "లు" : "నికి"}`),
        s && say(`${s} second${s > 1 ? "s" : ""}`, `${s} సెకన్లు`),
      ].filter(Boolean).join(" ");
      return say(`Starting a timer for ${length}.`, `${length} timer మొదలుపెడుతున్నాను.`);
    },
    noClock: say("Your clock app can't take that from me.", "Clock app నా నుంచి తీసుకోదు."),

    // Weather
    weatherPlace: say("Which city? I'll remember it.", "ఏ ఊరు? గుర్తుంచుకుంటాను."),
    placeMissing: say("I can't find that place.", "ఆ ఊరు కనిపించలేదు."),
    weather: (w: { place: string; temperature_c: number; condition: string; today_max_c: number; rain_chance_percent: number | null }) => say(
      `${w.place}: ${Math.round(w.temperature_c)} degrees, ${WEATHER[w.condition]}. High of ${Math.round(w.today_max_c)}${w.rain_chance_percent === null ? "" : `, ${w.rain_chance_percent} percent chance of rain`}.`,
      `${w.place}: ${Math.round(w.temperature_c)} డిగ్రీలు, ${WEATHER[w.condition]}. గరిష్ఠం ${Math.round(w.today_max_c)}${w.rain_chance_percent === null ? "" : `, వర్షానికి ${w.rain_chance_percent} శాతం అవకాశం`}.`),
    weatherTomorrow: (w: { place: string; tomorrow_min_c: number; tomorrow_max_c: number; tomorrow_rain_chance_percent: number | null }) => say(
      `${w.place} tomorrow: ${Math.round(w.tomorrow_min_c)} to ${Math.round(w.tomorrow_max_c)} degrees${w.tomorrow_rain_chance_percent === null ? "" : `, ${w.tomorrow_rain_chance_percent} percent chance of rain`}.`,
      `రేపు ${w.place}: ${Math.round(w.tomorrow_min_c)} నుంచి ${Math.round(w.tomorrow_max_c)} డిగ్రీలు${w.tomorrow_rain_chance_percent === null ? "" : `, వర్షానికి ${w.tomorrow_rain_chance_percent} శాతం అవకాశం`}.`),

    // The user's records
    tasks: (mission: string | null, open: string[], offset: number) => {
      if (!mission && open.length === 0) return say(`Nothing is planned for ${offset === 1 ? "tomorrow" : "today"}.`, `${when(offset)} ఏమీ ప్లాన్ చెయ్యలేదు.`);
      const rest = open.filter((title) => title !== mission);
      return [
        mission && say(`Mission: ${mission}.`, `మిషన్: ${mission}.`),
        rest.length > 0 && say(`${rest.length} task${rest.length > 1 ? "s" : ""}${mission ? " besides it" : ""}: ${list(rest.slice(0, 4))}${rest.length > 4 ? ", and more" : ""}.`,
          `${mission ? "ఇంకా " : ""}${rest.length} పనులు: ${list(rest.slice(0, 4))}${rest.length > 4 ? ", ఇంకా ఉన్నాయి" : ""}.`),
      ].filter(Boolean).join(" ");
    },
    remindWhat: say("What should I remind you about?", "ఏం గుర్తు చెయ్యాలి?"),
    remindWhen: say("When?", "ఎప్పుడు?"),
    confirmReminder: (title: string, at: Date, now: Date) => {
      const days = Math.round((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
      const day = days === 0 ? say("today", "ఈ రోజు") : days === 1 ? say("tomorrow", "రేపు") : at.toLocaleDateString(locale, { weekday: "long" });
      const time = clock(at.getHours(), at.getMinutes(), te);
      return say(`Remind you “${title}” ${day} at ${time}?`, `${day} ${time} కి “${title}” గుర్తు చెయ్యనా?`);
    },
    reminderSet: say("I'll remind you.", "గుర్తు చేస్తాను."),
    reminderSilent: say("Saved, but this phone can't show it: turn on notifications for Wake Up Ram.", "Save చేశాను, కానీ notifications ఆఫ్‌లో ఉన్నాయి. Wake Up Ram కి ఆన్ చెయ్యి."),
    confirmTaskDone: (title: string) => say(`Mark “${title}” as done?`, `“${title}” పూర్తయిందని గుర్తు పెట్టనా?`),
    confirmTaskNew: (title: string, offset: number) => say(`Add “${title}” for ${offset === 1 ? "tomorrow" : "today"}?`, `${when(offset)} “${title}” చేర్చనా?`),
    confirmExpense: (amount: number, category: string) => say(`Record ${money(amount)} for ${category}?`, `${category} కి ${money(amount)} రాయనా?`),
    confirmNavigation: (place: string) => say(`Open directions to ${place}?`, `${place} కి దారి తెరవనా?`),
    notFound: (title: string) => say(`I can't find “${title}”.`, `“${title}” కనిపించలేదు.`),
    whatTitle: say("Which one?", "ఏది?"),
    done: say("Done.", "అయ్యింది."),
    saved: say("Saved.", "Save చేశాను."),
    habits: (doneNames: string[], left: string[]) => left.length + doneNames.length === 0
      ? say("You have no habits due today.", "ఈ రోజు అలవాట్లు ఏమీ లేవు.")
      : left.length === 0 ? say(`All ${doneNames.length} habits are done today.`, `ఈ రోజు ${doneNames.length} అలవాట్లూ పూర్తయ్యాయి.`)
        : say(`${doneNames.length} done, ${left.length} left: ${list(left.slice(0, 4))}.`, `${doneNames.length} పూర్తి, ${left.length} మిగిలాయి: ${list(left.slice(0, 4))}.`),
    health: (h: { water: number; sleep: number | null; workout: number }) => say(
      `Today you've logged ${(h.water / 1000).toFixed(1)} litres of water and ${h.workout} minutes of exercise. ${h.sleep === null ? "No sleep is logged for last night." : `Last night you slept ${Math.floor(h.sleep / 60)} hours ${h.sleep % 60} minutes.`}`,
      `ఈ రోజు ${(h.water / 1000).toFixed(1)} లీటర్ల నీళ్ళు, ${h.workout} నిమిషాల వ్యాయామం నమోదయ్యాయి. ${h.sleep === null ? "నిన్న రాత్రి నిద్ర నమోదు కాలేదు." : `నిన్న రాత్రి నిద్ర ${Math.floor(h.sleep / 60)} గంటల ${h.sleep % 60} నిమిషాలు.`}`),
    finance: (spent: number, income: number) => say(
      `This month you've logged ${money(spent)} spent and ${money(income)} received.`, `ఈ నెల ఖర్చు ${money(spent)}, వచ్చింది ${money(income)}.`),
    countdown: (title: string, days: number) => days === 0 ? say(`${title} is today.`, `${title} ఈ రోజే.`)
      : days === 1 ? say(`${title} is tomorrow.`, `${title} రేపే.`) : say(`${days} days until ${title}.`, `${title} కి ఇంకా ${days} రోజులు.`),
    noCountdown: say("There's no countdown for that. Add one in Countdowns.", "దానికి countdown లేదు. Countdowns లో చేర్చు."),

    // Other
    openingCamera: say("Opening the camera.", "Camera తెరుస్తున్నాను."),
    openingMap: (place: string) => say(`Opening directions to ${place}.`, `${place} కి దారి తెరుస్తున్నాను.`),
    whereTo: say("Where to?", "ఎక్కడికి?"),
    openingSettings: say("Opening the settings page. You flip the switch; I don't change it myself.", "Settings తెరుస్తున్నాను. Switch నువ్వే మార్చు; నేను మార్చను."),
    howMuch: say("How much?", "ఎంత?"),
    other: say("Other", "ఇతరం"),
  };
}
export type Replies = ReturnType<typeof repliesFor>;
