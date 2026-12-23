/** Routes a widget, notification or other intent may open. */
const OPENABLE = [
  "/", "/today", "/habits", "/countdowns", "/health", "/insights", "/notifications", "/smoking", "/settings", "/talk", "/assistant",
];

/** The in-app route inside a wakeupram://open/... address, or null. The
 * address arrives from outside the web app, so unknown paths are refused. */
export function routeFromIntent(url: string): string | null {
  const match = /^wakeupram:\/\/open(\/[^?#]*)(\?[^#]*)?$/.exec(url);
  if (!match || !OPENABLE.includes(match[1])) return null;
  return match[1] + (match[2] ?? "");
}

/** After sign-in: where the user was heading, if it's one of our own paths. */
export function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === "string" && /^\/(?![/\\])/.test(from) ? from : "/";
}
