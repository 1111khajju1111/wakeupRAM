// Fails when the web layer, the Kotlin code and the installed Capacitor
// plugins disagree about names they share. Nothing else would notice until a
// widget stayed empty on somebody's phone.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const main = "android/app/src/main";
const kotlinDir = `${main}/java/com/wakeupram/app`;
const kotlin = [
  ...readdirSync(join(root, kotlinDir)).filter((f) => /\.(kt|java)$/.test(f)).map((f) => read(`${kotlinDir}/${f}`)),
  ...["widget", "voice"].flatMap((folder) => readdirSync(join(root, kotlinDir, folder)).map((f) => read(`${kotlinDir}/${folder}/${f}`))),
].join("\n");
const problems = [];
const check = (ok, message) => ok || problems.push(message);

// Where @capacitor/preferences really keeps its data.
const plugin = "node_modules/@capacitor/preferences/android/src/main/java/com/capacitorjs/plugins/preferences";
const group = /DEFAULTS\.group = "(\w+)"/.exec(read(`${plugin}/PreferencesConfiguration.java`))?.[1];
check(read(`${plugin}/Preferences.java`).includes("getSharedPreferences(configuration.group"), "Preferences no longer uses SharedPreferences");
check(kotlin.includes(`PREFERENCES_FILE = "${group}"`), `Kotlin reads a different file than the plugin's "${group}"`);
const key = /WIDGET_SESSION_KEY = "([^"]+)"/.exec(read("src/services/widgetSession.ts"))?.[1];
check(kotlin.includes(`KEY = "${key}"`), `Kotlin doesn't read "${key}"`);

// Every plugin and method the web layer calls exists in Kotlin, and is registered.
const native = read("src/services/native.ts");
for (const [, name] of native.matchAll(/registerPlugin<\w+>\("(\w+)"\)/g)) {
  check(kotlin.includes(`name = "${name}"`), `No Kotlin plugin named ${name}`);
  check(kotlin.includes(`registerPlugin(${name}Plugin.class)`), `${name}Plugin isn't registered in MainActivity`);
}
const inherited = ["checkPermissions", "requestPermissions", "addListener"];
for (const [, method] of native.matchAll(/^ {2}(\w+)\(/gm)) {
  check(inherited.includes(method) || new RegExp(`@PluginMethod\\s+fun ${method}\\(`).test(kotlin), `No @PluginMethod ${method}`);
}

// Routes the widgets open are ones the app accepts.
const openable = [...read("src/app/routes.ts").split("];")[0].matchAll(/"(\/[a-z]*)"/g)].map((m) => m[1]);
for (const [, route] of kotlin.matchAll(/"(\/[a-z]+)(?:\?\w+=[^"]*)?"/g)) {
  check(openable.includes(route), `Kotlin opens ${route}, which routes.ts refuses`);
}

// Five widgets, each complete; both languages complete.
const manifest = read(`${main}/AndroidManifest.xml`);
const names = (lang) => [...read(`${main}/res/${lang}/widget_strings.xml`).matchAll(/<(?:string|plurals) name="(\w+)"/g)].map((m) => m[1]).sort();
check(JSON.stringify(names("values")) === JSON.stringify(names("values-te")), "Widget strings differ between English and Telugu");
for (const kind of ["mission", "countdown", "habits", "health", "insight"]) {
  check(manifest.includes(`@xml/widget_${kind}_info`) && manifest.includes(`@string/widget_${kind}_name`), `Widget ${kind} isn't in the manifest`);
  check(readdirSync(join(root, main, "res/drawable-nodpi")).includes(`widget_preview_${kind}.png`), `Widget ${kind} has no preview`);
}

// Voice: strings in both languages, the same models downloaded and looked
// for, and one list of actions in the app and on the server.
const voiceNames = (lang) => [...read(`${main}/res/${lang}/voice_strings.xml`).matchAll(/<string name="(\w+)"/g)].map((m) => m[1]).sort();
check(JSON.stringify(voiceNames("values")) === JSON.stringify(voiceNames("values-te")), "Voice strings differ between English and Telugu");
check(/ListeningService"\s+android:exported="false"\s+android:foregroundServiceType="microphone"/.test(manifest), "ListeningService must be unexported, of type microphone");
const fetched = read("scripts/fetch-voice-models.mjs");
for (const [, file] of kotlin.split("MODEL_FILES = listOf(")[1].split(")")[0].matchAll(/"([\w.-]+)"/g)) {
  check(fetched.includes(`"${file}"`), `voice:models doesn't fetch ${file}`);
}
const actions = [...read("src/assistant/intents.ts").split("] as const")[0].matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]).sort();
const server = [...read("../backend/app/ai/intents.py").matchAll(/^ {4}([A-Z_]+) = "\1"/gm)].map((m) => m[1]).sort();
check(JSON.stringify(actions) === JSON.stringify(server), "The app and the server list different voice actions");

// One Capacitor major version.
const { dependencies, devDependencies } = JSON.parse(read("package.json"));
const majors = new Set(
  Object.keys({ ...dependencies, ...devDependencies }).filter((n) => n.startsWith("@capacitor/"))
    .map((n) => JSON.parse(read(`node_modules/${n}/package.json`)).version.split(".")[0]),
);
check(majors.size === 1, `Mixed Capacitor versions: ${[...majors]}`);

if (problems.length) {
  console.error(problems.map((p) => `✗ ${p}`).join("\n"));
  process.exit(1);
}
console.log("Android contracts hold.");
