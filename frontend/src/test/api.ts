import { vi } from "vitest";
import type { User } from "../types";

type Reply = { status?: number; body?: unknown } | Error;
type Route = Reply | ((body: unknown, url: string) => Reply);

/** Replaces fetch with a table of "METHOD /path" -> reply. An unlisted call
 * fails the test instead of passing unnoticed. */
export function mockApi(routes: Record<string, Route>) {
  const calls: { key: string; body: unknown; headers: Headers }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input).replace("https://api.example.test", "");
    const key = `${init.method ?? "GET"} ${url.split("?")[0]}`;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ key, body, headers: new Headers(init.headers) });
    const route = routes[key];
    if (!route) throw new Error(`Unexpected request: ${key}`);
    const reply = typeof route === "function" ? route(body, url) : route;
    if (reply instanceof Error) throw new TypeError(reply.message);
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(reply.body ?? {}), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, count: (key: string) => calls.filter((call) => call.key === key).length, routes };
}

export const testUser: User = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "ram@example.com",
  is_active: true,
  is_verified: false,
  created_at: "2026-01-01T00:00:00Z",
  profile: {
    display_name: "Ram",
    preferred_language: "en",
    theme_preference: "light",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    onboarding_completed: true,
  },
};

export const signIn = () =>
  localStorage.setItem("CapacitorStorage.wake_up_ram.auth_tokens", JSON.stringify({ accessToken: "a1", refreshToken: "r1" }));
