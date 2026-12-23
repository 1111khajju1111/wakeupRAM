/** Whole-app tests: real router, auth state and screens over a fake API. */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import i18n from "../i18n";
import en from "../i18n/en.json";
import te from "../i18n/te.json";
import { mockApi, signIn, testUser } from "../test/api";
import { localIsoDate } from "../services/dates";
import { returnPath, routeFromIntent } from "./routes";

const today = { mission: null, habits_due_today: [], active_goals_count: 0, active_countdown: null };
const base = { "GET /api/v1/users/me": { body: testUser }, "GET /api/v1/today": { body: today } };
const at = (path: string) => window.history.pushState(null, "", path);

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("en");
  at("/");
});

describe("session", () => {
  it("sends a signed-out visitor to sign in, then on to where they were going", async () => {
    at("/countdowns?focus=c1");
    mockApi({
      ...base,
      "POST /api/v1/auth/login": { body: { access_token: "a", refresh_token: "r", token_type: "bearer" } },
      "GET /api/v1/countdowns": { body: [] },
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("Email"), "ram@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "strongpassword123");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Countdowns" })).toBeInTheDocument();
    expect(window.location.search).toBe("?focus=c1");
  });

  it("stays signed in when the server can't be reached", async () => {
    signIn();
    const api = mockApi({ ...base, "GET /api/v1/users/me": new Error("offline") });
    render(<App />);
    expect(await screen.findByText("Can't reach the server")).toBeInTheDocument();
    expect(localStorage.length).toBe(1);
    api.routes["GET /api/v1/users/me"] = { body: testUser };
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Ram." })).toBeInTheDocument();
  });

  it("drops an expired session", async () => {
    signIn();
    mockApi({ "GET /api/v1/users/me": { status: 401 }, "POST /api/v1/auth/refresh": { status: 401 } });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });

  it("revokes the session on the server when signing out, and signs out offline too", async () => {
    signIn();
    at("/settings");
    const api = mockApi({
      ...base,
      "GET /api/v1/widgets/preferences": { status: 500 },
      "POST /api/v1/auth/logout": new Error("offline"),
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(api.count("POST /api/v1/auth/logout")).toBe(1);
    expect(localStorage.length).toBe(0);
  });

  it("reports the device timezone once so 'today' is right", async () => {
    signIn();
    const abroad = { ...testUser, profile: { ...testUser.profile!, timezone: "Pacific/Kiritimati" } };
    const api = mockApi({
      ...base, "GET /api/v1/users/me": { body: abroad }, "PATCH /api/v1/users/me/profile": { body: testUser },
    });
    render(<App />);
    await waitFor(() => expect(api.count("PATCH /api/v1/users/me/profile")).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith("PATCH"))!.body).toEqual({ timezone: testUser.profile!.timezone });
  });
});

describe("first run", () => {
  it("explains permissions, requests none, and continues without them", async () => {
    signIn();
    const isNew = { ...testUser, profile: { ...testUser.profile!, onboarding_completed: false } };
    const api = mockApi({
      ...base, "GET /api/v1/users/me": { body: isNew }, "PATCH /api/v1/users/me/profile": { body: testUser },
    });
    render(<App />);
    expect(await screen.findByText("What the app may ask for")).toBeInTheDocument();
    for (const name of ["Microphone", "Notifications", "Call recording"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText("No mission set for today yet.")).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.startsWith("PATCH"))!.body).toMatchObject({ onboarding_completed: true });
  });
});

describe("account pages", () => {
  it.each(["/privacy", "/terms", "/delete-account", "/forgot-password"])("%s opens without an account", async (path) => {
    at(path);
    mockApi({});
    render(<App />);
    expect((await screen.findAllByRole("heading"))[0]).toBeInTheDocument();
    expect(window.location.pathname).toBe(path);
  });

  it("resets a password from a link and takes the token out of the address bar", async () => {
    at("/reset-password#token=abc");
    const api = mockApi({ "POST /api/v1/auth/reset-password": { body: { detail: "ok" } } });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("New password"), "brandnewpassword");
    expect(window.location.hash).toBe("");
    await userEvent.click(screen.getByRole("button", { name: "Save password" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Password changed");
    expect(api.calls[0].body).toEqual({ token: "abc", new_password: "brandnewpassword" });
  });

  it("says when the server can't send email instead of pretending", async () => {
    at("/forgot-password");
    mockApi({ "POST /api/v1/auth/forgot-password": { status: 503 } });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("Email"), "ram@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("can't send email");
  });

  it("deletes the account only with the right password", async () => {
    signIn();
    at("/settings");
    const api = mockApi({
      ...base,
      "GET /api/v1/widgets/preferences": { status: 500 },
      "POST /api/v1/users/me/delete": (body) =>
        (body as { password: string }).password === "right" ? { status: 204 } : { status: 403 },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete your account" }));
    const password = screen.getByLabelText("Password");
    await userEvent.type(password, "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't right");
    await userEvent.clear(password);
    await userEvent.type(password, "right");
    await userEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(api.count("POST /api/v1/users/me/delete")).toBe(2);
  });
});

describe("memory", () => {
  it("separates what the user said from what Ram guessed, and forgets on request", async () => {
    signIn();
    at("/memory");
    const memory = { category: "fact", status: "active", created_at: "2026-01-01T00:00:00Z" };
    mockApi({
      ...base,
      "GET /api/v1/memories": {
        body: [
          { ...memory, id: "m1", content: "I train at 6am", source: "user_stated", confidence: 1 },
          { ...memory, id: "m2", content: "Skips lunch", source: "conversation_extracted", confidence: 0.6 },
        ],
      },
      "DELETE /api/v1/memories/m2": { status: 204 },
    });
    render(<App />);
    const guess = (await screen.findByText("Skips lunch")).closest("li")!;
    expect(guess).toHaveTextContent("from a chat · 60% sure");
    expect(screen.getByText("I train at 6am").closest("li")).not.toHaveTextContent("sure");
    await userEvent.click(within(guess).getByRole("button", { name: "Forget" }));
    expect(screen.getByText("Skips lunch")).toBeInTheDocument(); // one tap isn't enough
    await userEvent.click(within(guess).getByRole("button", { name: "Tap again to delete" }));
    await waitFor(() => expect(screen.queryByText("Skips lunch")).not.toBeInTheDocument());
  });
});

describe("chat", () => {
  const conversation = { id: "c1", title: null, mode: "adaptive", last_message_at: null, created_at: "2026-01-01T00:00:00Z" };
  const reply = { id: "m1", role: "assistant", content: "Start small.", is_fallback: false, created_at: "2026-01-01T00:00:00Z" };

  it("reports an AI reply", async () => {
    signIn();
    at("/talk");
    const api = mockApi({
      ...base,
      "GET /api/v1/conversations": { body: [conversation] },
      "GET /api/v1/conversations/c1/messages": { body: [reply] },
      "POST /api/v1/conversations/messages/m1/report": { status: 201, body: {} },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Report" }));
    await userEvent.click(screen.getByRole("button", { name: "Wrong" }));
    expect(await screen.findByText("Reported. Thank you.")).toBeInTheDocument();
    expect(api.calls.at(-1)!.body).toEqual({ reason: "inaccurate" });
  });

  it("gives the text back when sending fails", async () => {
    signIn();
    at("/talk");
    mockApi({
      ...base,
      "GET /api/v1/conversations": { body: [conversation] },
      "GET /api/v1/conversations/c1/messages": { body: [] },
      "POST /api/v1/conversations/c1/messages": new Error("offline"),
    });
    render(<App />);
    const box = await screen.findByLabelText("Talk to Ram");
    await userEvent.type(box, "hello{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("didn't go through");
    expect(box).toHaveValue("hello");
  });
});

describe("countdowns", () => {
  it("edits, clearing the category, without creating a second one", async () => {
    signIn();
    at("/countdowns");
    const countdown = {
      id: "c1", title: "Exam", target_datetime: "2030-01-01T10:00:00Z", category: "college", notes: null,
      priority: "high", repeat_rule: "none", notification_offsets_minutes: [60], is_active: true,
    };
    const api = mockApi({
      ...base, "GET /api/v1/countdowns": { body: [countdown] }, "PATCH /api/v1/countdowns/c1": { body: countdown },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await userEvent.clear(screen.getByLabelText(/Category/));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.count("PATCH /api/v1/countdowns/c1")).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith("PATCH"))!.body).toEqual({
      title: "Exam", target_datetime: "2030-01-01T10:00:00.000Z", priority: "high", repeat_rule: "none", category: null,
    });
    expect(api.count("POST /api/v1/countdowns")).toBe(0);
  });
});

describe("failures nobody handled", () => {
  it("are shown rather than lost", async () => {
    signIn();
    mockApi(base);
    render(<App />);
    await screen.findByRole("heading", { name: "Ram." });
    const { NetworkError } = await import("../services/apiClient");
    const event = new Event("unhandledrejection") as Event & { reason: unknown };
    event.reason = new NetworkError();
    window.dispatchEvent(event);
    expect(await screen.findByText(/Nothing was saved/)).toBeInTheDocument();
  });
});

describe("small rules", () => {
  it("opens only known routes from outside", () => {
    expect(routeFromIntent("wakeupram://open/countdowns?focus=1")).toBe("/countdowns?focus=1");
    expect(routeFromIntent("wakeupram://open/")).toBe("/");
    for (const bad of ["wakeupram://open/delete-account", "https://evil.example/today", "wakeupram://open//evil.example", "wakeupram://other/today"]) {
      expect(routeFromIntent(bad)).toBeNull();
    }
  });

  it("returns only to our own paths after sign-in", () => {
    expect(returnPath({ from: "/health" })).toBe("/health");
    for (const bad of [null, {}, { from: "//evil.example" }, { from: "/\\evil.example" }, { from: "https://evil.example" }]) {
      expect(returnPath(bad)).toBe("/");
    }
  });

  it("uses the local calendar day", () => {
    const justAfterMidnight = new Date(2027, 2, 11, 0, 30);
    expect(localIsoDate(justAfterMidnight)).toBe("2027-03-11");
  });

  it("has every text in both languages, with the same placeholders", () => {
    const flat = (value: object, prefix = ""): Record<string, string> =>
      Object.entries(value).reduce<Record<string, string>>(
        (all, [key, item]) =>
          typeof item === "string" ? { ...all, [prefix + key]: item } : { ...all, ...flat(item, `${prefix}${key}.`) },
        {},
      );
    const [english, telugu] = [flat(en), flat(te)];
    expect(Object.keys(telugu).sort()).toEqual(Object.keys(english).sort());
    const placeholders = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort();
    for (const key of Object.keys(english)) expect(placeholders(telugu[key]), key).toEqual(placeholders(english[key]));
  });
});

vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(async () => ({ remove: vi.fn() })), getLaunchUrl: vi.fn() } }));

describe("the assistant when the server can't be reached", () => {
  it("opens for the account that was signed in, and only then", async () => {
    signIn();
    localStorage.setItem("CapacitorStorage.wake_up_ram.last_user", JSON.stringify(testUser));
    mockApi({ "GET /api/v1/users/me": new Error("offline"), "GET /api/v1/voice/settings": new Error("offline") });
    window.history.pushState({}, "", "/assistant");
    const { unmount } = render(<App />);
    expect(await screen.findByLabelText("Type a command")).toBeInTheDocument();
    unmount();
    window.history.pushState({}, "", "/money");
    render(<App />);
    expect(await screen.findByText("Can't reach the server")).toBeInTheDocument();
    window.history.pushState({}, "", "/");
  });
});
