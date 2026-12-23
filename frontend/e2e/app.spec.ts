import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PASSWORD = "strongpassword123";
const API = "http://localhost:8123/api/v1";
let counter = 0;
const newEmail = () => `e2e-${Date.now()}-${(counter += 1)}@example.com`;

/** Newest emailed link to `to` that opens `path`. */
async function mailedLink(to: string, path: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(() => {
      const mails = readFileSync(join(import.meta.dirname, ".mail.log"), "utf8").split("--- DEV EMAIL to ").slice(1);
      link = mails.filter((mail) => mail.startsWith(`${to} `)).map((mail) => /http\S+/.exec(mail)![0]).filter((url) => url.includes(path)).at(-1);
      return link;
    })
    .toBeTruthy();
  return link!;
}

async function register(page: Page, email = newEmail()) {
  await page.goto("/register");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("What the app may ask for")).toBeVisible();
  await page.getByLabel("Name").fill("Ram");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: "Ram." })).toBeVisible();
  return email;
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Calls the API as the signed-in user, to check what was really stored. */
function api<T>(page: Page, path: string): Promise<T> {
  return page.evaluate(async (url) => {
    const { accessToken } = JSON.parse(localStorage.getItem("CapacitorStorage.wake_up_ram.auth_tokens")!);
    return (await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })).json();
  }, API + path);
}

test("1. registration and email verification", async ({ page }) => {
  const email = await register(page);
  await page.goto("/settings");
  await expect(page.getByText("email not confirmed")).toBeVisible();
  await page.goto(await mailedLink(email, "/verify-email"));
  await expect(page).not.toHaveURL(/token/);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page.getByText("Email confirmed.")).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByText("email confirmed")).toBeVisible();
});

test("2. login and logout", async ({ page }) => {
  const email = await register(page);
  const { accessToken } = await page.evaluate(() => JSON.parse(localStorage.getItem("CapacitorStorage.wake_up_ram.auth_tokens")!));
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const after = await page.request.get(`${API}/users/me`, { headers: { Authorization: `Bearer ${accessToken}` } });
  expect(after.status()).toBe(401);
  await signIn(page, email, "wrong-password");
  await expect(page.getByRole("alert").first()).toContainText("don't match");
  await signIn(page, email);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible(); // back where they were
});

test("3. forgot and reset password", async ({ page }) => {
  const email = await register(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByRole("status")).toContainText("a link is on its way");
  const link = await mailedLink(email, "/reset-password");
  await page.goto(link);
  await page.getByLabel("New password").fill("a-brand-new-password");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("status")).toContainText("Password changed");
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await signIn(page, email, "a-brand-new-password");
  await expect(page.getByRole("heading", { name: "Ram." })).toBeVisible();
});

test("4 and 5. AI conversation, then reporting a reply", async ({ page }) => {
  await register(page);
  await page.goto("/talk");
  await page.getByLabel("Talk to Ram").fill("I missed my workout");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".talk-bubble--assistant")).toContainText("I missed my workout");
  await page.getByRole("button", { name: "Report" }).click();
  await page.getByRole("button", { name: "Wrong" }).click();
  await expect(page.getByText("Reported. Thank you.")).toBeVisible();
  await page.reload();
  await expect(page.locator(".talk-bubble--user")).toHaveText("I missed my workout");
});

test("6. goals and tasks, with the mission on the home screen", async ({ page }) => {
  await register(page);
  await page.goto("/goals");
  await page.getByLabel("Goal title").fill("Clear the backlog");
  await page.getByRole("button", { name: "Create goal" }).click();
  await expect(page.getByRole("heading", { name: "Clear the backlog" })).toBeVisible();
  await page.goto("/today");
  await page.getByLabel("Add a task for today").fill("Finish the demo");
  await page.getByLabel("Set as today's mission").check();
  await page.getByRole("button", { name: "Add" }).click();
  const task = page.locator(".task-list__item", { hasText: "Finish the demo" });
  await expect(task).toContainText("Mission");
  await page.goto("/");
  await expect(page.getByText("Finish the demo")).toBeVisible();
  await page.goto("/today");
  await task.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await expect(page.locator(".task-list__item--completed")).toContainText("Finish the demo");
  await task.getByRole("button", { name: "Delete" }).click();
  await task.getByRole("button", { name: "Tap again to delete" }).click();
  await expect(task).toHaveCount(0);
});

test("7. habit logging", async ({ page }) => {
  await register(page);
  await page.goto("/habits");
  await page.getByLabel("Add a daily habit").fill("Read");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "Mark done" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Done today" })).toBeDisabled();
  await page.goto("/");
  await expect(page.getByText("100%")).toBeVisible();
});

test("8. health tracking", async ({ page }) => {
  await register(page);
  await page.goto("/health");
  await page.getByRole("button", { name: /250/ }).click();
  await expect(page.getByText("250 ml", { exact: true }).first()).toBeVisible();
  await page.getByPlaceholder("Hours slept").fill("7.5");
  await page.getByLabel("Log last night's sleep").getByRole("button").click();
  await expect(page.getByText("7.5h")).toBeVisible();
});

test("9. finance entries", async ({ page }) => {
  await register(page);
  await page.goto("/money");
  const income = page.getByLabel("Log income");
  await income.getByPlaceholder(/Source/).fill("Salary");
  await income.getByPlaceholder("Amount").fill("5000");
  await income.getByRole("button").click();
  await expect(page.getByLabel("This month's finance summary")).toContainText("Income this month5000");
});

test("10 and 11. countdown lifecycle and its reminders", async ({ page }) => {
  await register(page);
  type Reminder = { title: string; trigger_at: string };
  const pending = () => api<Reminder[]>(page, "/notifications?status=pending");

  await page.goto("/countdowns");
  await page.getByLabel("What are you counting down to?").fill("Final exam");
  await page.getByLabel("Target date & time").fill("2030-01-10T09:30");
  await page.getByRole("button", { name: "Add" }).click();
  const item = page.locator(".countdowns-screen__item", { hasText: "Final exam" });
  await expect(item).toBeVisible();
  // 09:30 in India is 04:00 UTC; reminders a day and an hour before.
  expect((await pending()).map((r) => r.trigger_at).sort()).toEqual(["2030-01-09T04:00:00Z", "2030-01-10T03:00:00Z"]);

  await item.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Target date & time").fill("2030-02-10T09:30");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await pending()).map((r) => r.trigger_at).sort()).toEqual(["2030-02-09T04:00:00Z", "2030-02-10T03:00:00Z"]);

  await page.goto("/notifications");
  await expect(page.getByText('"Final exam" is 1 day away.')).toBeVisible();
  await page.goto("/");
  await expect(page.getByText("days until Final exam")).toBeVisible();
  const days = Number(await page.locator(".data-card", { hasText: "days until Final exam" }).locator("strong").textContent());
  expect(days).toBeGreaterThan(300);

  await page.goto("/countdowns");
  await item.getByRole("button", { name: "Delete" }).click();
  await item.getByRole("button", { name: "Tap again to delete" }).click();
  await expect(item).toHaveCount(0);
  expect(await pending()).toEqual([]);
});

test("12. voice call lifecycle with a simulated microphone and speaker", async ({ page }) => {
  await page.addInitScript(() => {
    const state = { open: 0, spoken: [] as string[] };
    Object.assign(window, { voiceTest: state });
    class FakeRecognition {
      onresult?: (event: unknown) => void;
      onend?: () => void;
      private live = false;
      start() {
        this.live = true;
        state.open += 1;
        if (state.spoken.length === 0) {
          setTimeout(() => this.live && this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "wake up" } }] }), 100);
        }
      }
      stop() {
        if (!this.live) return;
        this.live = false;
        state.open -= 1;
        setTimeout(() => this.onend?.(), 0);
      }
    }
    Object.assign(window, { SpeechRecognition: FakeRecognition, webkitSpeechRecognition: FakeRecognition });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        cancel() {},
        speak(utterance: SpeechSynthesisUtterance) {
          state.spoken.push(utterance.text);
          setTimeout(() => utterance.onend?.(new Event("end") as SpeechSynthesisEvent), 50);
        },
      },
    });
  });
  await register(page);
  await page.goto("/call");
  await page.getByRole("button", { name: "Start Call" }).click();
  const voice = () => page.evaluate(() => (window as unknown as { voiceTest: { open: number; spoken: string[] } }).voiceTest);
  await expect.poll(async () => (await voice()).spoken[0] ?? "").toContain("wake up"); // heard, answered, spoken
  await expect.poll(async () => (await voice()).open).toBe(1); // and listening again
  await page.getByRole("button", { name: "End Call" }).click();
  await expect(page.getByText("Call ended")).toBeVisible();
  expect((await voice()).open).toBe(0);
  const [call] = await api<{ status: string }[]>(page, "/calls");
  expect(call.status).toBe("completed");
});

test("13. account deletion in the app and from the public page", async ({ page, browser }) => {
  const email = await register(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Delete your account" }).click();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Delete forever" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await signIn(page, email);
  await expect(page.getByRole("alert").first()).toContainText("don't match");

  const second = await register(page);
  const visitor = await (await browser.newContext()).newPage(); // never signed in
  await visitor.goto("/delete-account");
  await visitor.getByLabel("Email").fill(second);
  await visitor.getByRole("button", { name: "Send link" }).click();
  await expect(visitor.getByRole("status")).toBeVisible();
  await visitor.goto(await mailedLink(second, "/delete-account"));
  await visitor.getByRole("button", { name: "Delete forever" }).click();
  await expect(visitor.getByText("Your account and data have been deleted.")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("memory: add, keep, forget", async ({ page }) => {
  await register(page);
  await page.goto("/memory");
  await page.getByLabel("Tell Ram something to remember").fill("I train at 6am");
  await page.getByRole("button", { name: "Save" }).click();
  await page.reload();
  const entry = page.locator("li", { hasText: "I train at 6am" });
  await entry.getByRole("button", { name: "Forget" }).click();
  await entry.getByRole("button", { name: "Tap again to delete" }).click();
  await page.reload();
  await expect(page.getByText("Nothing yet. Add something above.")).toBeVisible();
});

test("Telugu and dark theme are kept", async ({ page }) => {
  await register(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await page.getByRole("button", { name: "తెలుగు" }).click();
  await expect(page.getByRole("heading", { name: "సెట్టింగ్స్" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "సెట్టింగ్స్" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the installed web app opens offline and has valid icons", async ({ page, context }) => {
  await page.goto("/login");
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  const manifest = await (await page.request.get("/manifest.webmanifest")).json();
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).headers()["content-type"]).toBe("image/png");
  await context.setOffline(true);
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("voice commands: understood, confirmed, carried out and logged without the words", async ({ page }) => {
  await page.addInitScript(() => {
    const said = ["what is my mission today", "mark finish DSA as done", "yes", "ippudu time entha?"];
    class Recognition {
      onresult: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror = null;
      start() {
        setTimeout(() => {
          const transcript = said.shift();
          if (transcript) this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: true })] });
          this.onend?.();
        }, 150);
      }
      stop() { this.onend?.(); }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: Recognition, webkitSpeechRecognition: Recognition });
    speechSynthesis.speak = (utterance) => void setTimeout(() => utterance.onend?.(new Event("end") as SpeechSynthesisEvent), 50);
  });
  await register(page);
  await page.evaluate(async (base) => {
    const { accessToken } = JSON.parse(localStorage.getItem("CapacitorStorage.wake_up_ram.auth_tokens")!);
    const today = new Date().toLocaleDateString("en-CA");
    await fetch(`${base}/tasks`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ title: "Finish DSA", due_date: today, is_daily_mission: true }) });
  }, API);

  await page.getByRole("link", { name: "Ram", exact: true }).click();
  const talk = page.getByRole("button", { name: "Talk to Ram" });
  await talk.click();
  await expect(page.getByText("Mission: Finish DSA.")).toBeVisible();
  await expect(talk).toBeVisible();
  await talk.click();
  await expect(page.getByText("Done.", { exact: true })).toBeVisible(); // after the spoken yes
  expect((await api<{ status: string }[]>(page, "/tasks"))[0].status).toBe("completed");
  await expect(talk).toBeVisible();
  await talk.click();
  await expect(page.locator(".assistant__reply")).toContainText("ఇప్పుడు"); // answered in Telugu
  await expect(talk).toBeVisible();

  const box = page.getByLabel("Type a command");
  expect((await box.boundingBox())!.width).toBeGreaterThan(180);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await box.fill("I spent 250 rupees on food");
  await box.press("Enter");
  await expect(page.getByText("Record ₹250 for food?")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cancelled.")).toBeVisible();
  expect(await api<unknown[]>(page, "/finance/expenses")).toEqual([]);
  await box.fill("remind me to call Ravi tomorrow at 9:15 pm");
  await box.press("Enter");
  await expect(page.getByText(/Remind you “Call Ravi” tomorrow at 9:15/)).toBeVisible();
  await page.getByRole("button", { name: "Yes" }).click();
  // 21:15 in India is 15:45 UTC.
  await expect.poll(async () => (await api<{ title: string; trigger_at: string }[]>(page, "/notifications?status=pending"))
    .filter((r) => r.title === "Call Ravi").map((r) => r.trigger_at.slice(11, 16))).toEqual(["15:45"]);
  await expect(page.getByRole("button", { name: "Yes" })).toBeHidden();
  await box.fill("open Instagram");
  await box.press("Enter");
  await expect(page.getByText("That needs the Android app.")).toBeVisible();

  await page.getByRole("link", { name: "Voice settings" }).click();
  await expect(page.getByText("New expense · cancelled")).toBeVisible();
  // Everything but the row's own id and time, which are random and can contain "250".
  const logged = (await api<Record<string, unknown>[]>(page, "/voice/commands")).map(({ id: _id, created_at: _at, ...rest }) => rest);
  expect(logged.length).toBeGreaterThan(0);
  expect(JSON.stringify(logged)).not.toMatch(/food|250|DSA|Instagram|Ravi/);
  await page.getByLabel("Keep a history").click();
  await expect(page.getByText("New expense · cancelled")).toBeHidden();
  await expect.poll(() => api<unknown[]>(page, "/voice/commands")).toEqual([]);
});
