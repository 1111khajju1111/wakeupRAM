// Draws the widget-picker previews from the real layout, colour and string
// files, so a preview can't drift from the widget.
//   node brand/build-widget-previews.mjs [--sheet out.png]
// This approximates Android's LinearLayout with flexbox. It is NOT a device
// screenshot, and the sample text exists only in these pictures.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const res = join(root, "android/app/src/main/res");
const CHROME = process.env.CHROME ?? "google-chrome";
const xml = (file) => new JSDOM(readFileSync(join(res, file), "utf8"), { contentType: "text/xml" }).window.document;

function values(file, tag) {
  return Object.fromEntries([...xml(file).querySelectorAll(tag)].map((e) => [e.getAttribute("name"), e.textContent.replace(/\\'/g, "'")]));
}
const light = values("values/colors.xml", "color");
const dark = { ...light, ...values("values-night/colors.xml", "color") };
const strings = { en: values("values/widget_strings.xml", "string") };
strings.te = { ...strings.en, ...values("values-te/widget_strings.xml", "string") };
const fmt = (text, ...args) => text.replace(/%(\d)\$[sd]/g, (_, n) => args[n - 1]).replace(/%%/g, "%");

function drawable(name, colors, w, h) {
  const svg = xml(`drawable/${name}.xml`).documentElement;
  const a = (e, k) => e.getAttribute(`android:${k}`);
  const color = (v) => (v ? colors[v.replace("@color/", "")] ?? v : "none");
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${a(svg, "viewportWidth")} ${a(svg, "viewportHeight")}">${[...svg.querySelectorAll("path")]
    .map((p) => `<path d="${a(p, "pathData")}" fill="${color(a(p, "fillColor"))}" stroke="${color(a(p, "strokeColor"))}" stroke-width="${a(p, "strokeWidth") ?? 0}" stroke-linecap="round" stroke-linejoin="round"/>`)
    .join("")}</svg>`;
}

function view(e, data, colors, parentHorizontal) {
  const a = (k) => e.getAttribute(`android:${k}`);
  const id = (a("id") ?? "").replace(/.*\//, "");
  const given = data[id];
  if (given === null || (given === undefined && a("visibility") === "gone")) return "";
  const dp = (v) => (v?.endsWith("dp") ? `${parseFloat(v)}px` : null);
  const s = [];
  for (const [axis, key] of [["width", "layout_width"], ["height", "layout_height"]]) {
    const v = a(key);
    if (v === "match_parent") s.push(axis === "width" ? (parentHorizontal ? "flex:1" : "align-self:stretch") : "");
    else if (dp(v) && dp(v) !== "0px") s.push(`${axis}:${dp(v)}`);
  }
  if (a("layout_weight")) s.push("flex:1 1 0;min-width:0;min-height:0");
  else s.push("flex-shrink:0");
  if (a("minHeight")) s.push(`min-height:${dp(a("minHeight"))}`);
  if (a("minWidth")) s.push(`min-width:${dp(a("minWidth"))}`);
  for (const [k, css] of [["Start", "left"], ["Top", "top"], ["End", "right"], ["Bottom", "bottom"]]) {
    if (a(`padding${k}`)) s.push(`padding-${css}:${dp(a(`padding${k}`))}`);
    if (a(`layout_margin${k}`)) s.push(`margin-${css}:${dp(a(`layout_margin${k}`))}`);
  }
  if (a("background") === "@drawable/widget_button") s.push(`border:1px solid ${colors.widget_ink};border-radius:6px`);

  if (e.tagName === "ImageView") {
    const name = (given ?? a("src")).replace("@drawable/", "");
    const pad = (k) => parseFloat(dp(a(`padding${k}`)) ?? 0);
    const w = parseFloat(a("layout_width")) - pad("Start") - pad("End");
    const h = parseFloat(a("layout_height")) - pad("Top") - pad("Bottom");
    return `<div style="${s.join(";")};line-height:0">${drawable(name, colors, w, h)}</div>`;
  }
  if (e.tagName === "ProgressBar") {
    return `<div style="${s.join(";")};background:${colors.widget_line}"><div style="height:100%;width:${given ?? 0}%;background:${colors.widget_ink}"></div></div>`;
  }
  if (e.tagName === "TextView" || e.tagName === "Chronometer") {
    const lines = a("maxLines") ?? 9;
    const centered = a("gravity") === "center";
    return `<div style="${s.join(";")};color:${colors[a("textColor").replace("@color/", "")]};font-size:${parseFloat(a("textSize"))}px;line-height:1.25;${a("fontFamily") ? "font-family:'DejaVu Sans Mono','Noto Sans Telugu',monospace;" : ""}${a("textStyle") ? "font-weight:700;" : ""}${centered ? "display:flex;align-items:center;justify-content:center;" : `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${lines};overflow:hidden;`}">${given ?? ""}</div>`;
  }
  const horizontal = a("orientation") === "horizontal";
  s.push(`display:flex;flex-direction:${horizontal ? "row" : "column"};align-items:${horizontal ? (a("gravity") === "center_vertical" ? "center" : "baseline") : "stretch"}`);
  return `<div style="${s.join(";")}">${[...e.children].map((c) => view(c, data, colors, horizontal)).join("")}</div>`;
}

function widget(layout, data, { width, height, colors = light }) {
  const inner = view(xml(`layout/${layout}.xml`).documentElement, data, colors, false);
  return `<div style="width:${width}px;height:${height}px;display:flex;border:1px solid ${colors.widget_line};border-radius:20px;background:${colors.widget_surface};overflow:hidden;font-family:Roboto,'Noto Sans Telugu','Noto Sans',Arial,sans-serif"><div style="flex:1;display:flex;min-width:0">${inner.replace("align-self:stretch", "flex:1;min-width:0")}</div></div>`;
}

const t = (lang, key, ...args) => fmt(strings[lang][key], ...args);
const row = (n, title, streak, done) => ({ [`habit_row_${n}`]: "", [`habit_title_${n}`]: title, [`habit_streak_${n}`]: streak, [`habit_check_${n}`]: done ? "widget_check_on" : "widget_check_off" });

export const samples = {
  mission: (l) => ["widget_mission", { widget_label: l === "te" ? "శుక్ర, 18 డిసెం" : "Fri, 18 Dec", mission_title: l === "te" ? "ప్రాజెక్ట్ డెమో పూర్తి చేయి" : "Finish the project demo", mission_progress: 60, mission_tasks: t(l, "widget_mission_tasks", 3, 5), mission_streak: l === "te" ? "వరుసగా 4 రోజులు" : "4 day streak" }, 250, 130],
  countdown: (l) => ["widget_countdown", { widget_label: t(l, "widget_countdown_label"), countdown_title: l === "te" ? "చివరి పరీక్ష" : "Final exam", countdown_number: "12", countdown_unit: l === "te" ? "రోజులు" : "days", countdown_date: "30 Dec 2026, 9:30 am", countdown_priority: t(l, "widget_priority_high") }, 190, 160],
  habits: (l) => ["widget_habits", { widget_label: t(l, "widget_habits_label"), habits_summary: t(l, "widget_habits_summary", 1, 3, 33), habits_progress: 33, ...row(1, l === "te" ? "20 పేజీలు చదువు" : "Read 20 pages", "4", false), ...row(2, l === "te" ? "కోడింగ్ సాధన" : "Coding practice", "11", false), ...row(3, l === "te" ? "ఉదయం నడక" : "Morning walk", "6", true) }, 250, 196],
  health: (l) => ["widget_health", { widget_label: t(l, "widget_health_label"), health_goals: t(l, "widget_goals_met", 1, 3), health_water_row: "", health_water_label: t(l, "widget_water"), health_water_value: t(l, "widget_ml_of", "1,250", "2,500"), health_add_water: t(l, "widget_add_water", 250), health_water_progress: 50, health_workout_row: "", health_workout_label: t(l, "widget_workout"), health_workout_value: t(l, "widget_of", t(l, "widget_minutes", 30), t(l, "widget_minutes", 30)), health_sleep_row: "", health_sleep_label: t(l, "widget_sleep"), health_sleep_value: t(l, "widget_hours_minutes", 6, 45) }, 290, 180],
  insight: (l) => ["widget_insight", { widget_label: t(l, "widget_insight_label"), insight_basis: t(l, "widget_insight_known"), insight_observation: l === "te" ? "కోడింగ్ సాధన: చేయాల్సిన గత 14 రోజుల్లో 11 రోజులు చేశారు." : "Coding practice: done 11 of the last 14 days it was due.", insight_suggestion: l === "te" ? "→ ఈరోజు దీనికి ఒక సమయం నిర్ణయించుకోండి." : "→ Pick a fixed time for it today." }, 290, 160],
};

const temp = mkdtempSync(join(tmpdir(), "widgets-"));
function shoot(html, file, width, height, background = "00000000") {
  const page = join(temp, "p.html");
  writeFileSync(page, `<meta charset="utf-8"><style>*{box-sizing:border-box;margin:0}</style>${html}`);
  execFileSync(CHROME, ["--headless", "--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=2", `--default-background-color=${background}`, `--window-size=${width},${height}`, `--screenshot=${file}`, `file://${page}`], { stdio: "ignore" });
}

const sheet = process.argv.indexOf("--sheet");
if (sheet > 0) {
  const states = ["widget_signed_out", "widget_session_expired", "widget_offline", "widget_new_day"].map((k) =>
    widget("widget_message", { widget_label: "HABITS", widget_message_title: t("en", k), widget_message_hint: t("en", k === "widget_offline" ? "widget_offline_hint" : k === "widget_new_day" ? "widget_saving" : "widget_tap_sign_in") }, { width: 200, height: 110 }));
  const band = (lang, colors) => `<div style="display:flex;flex-wrap:wrap;gap:14px;padding:18px;background:${colors === light ? "#b9c3cc" : "#2b3138"}">${Object.values(samples).map((s) => { const [layout, data, width, height] = s(lang); return widget(layout, data, { width, height, colors }); }).join("")}</div>`;
  shoot(band("en", light) + band("te", dark) + `<div style="display:flex;gap:14px;padding:18px;background:#b9c3cc">${states.join("")}</div>`, process.argv[sheet + 1], 900, 1010);
} else {
  for (const [name, sample] of Object.entries(samples)) {
    const [layout, data, width, height] = sample("en");
    shoot(widget(layout, data, { width, height }), join(res, `drawable-nodpi/widget_preview_${name}.png`), width, height);
  }
}
rmSync(temp, { recursive: true });
