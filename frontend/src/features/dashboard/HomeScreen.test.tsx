import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { mockApi, testUser } from "../../test/api";

const native = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("../../services/native", async () => ({
  isAndroid: () => true, HeyRam: native, SecureStore: (await import("../../test/secureStore")).fakeSecureStore,
}));
vi.mock("../../store/AuthContext", () => ({ useAuth: () => ({ user: testUser }) }));

import { HomeScreen } from "./HomeScreen";

const inDays = (days: number) => { const at = new Date(); at.setDate(at.getDate() + days); at.setHours(0, 5); return at.toISOString(); };
const today = {
  mission: { id: "m", title: "Finish the resume", description: null },
  habits_due_today: [{ id: "1", completed_today: true }, { id: "2", completed_today: false }],
  active_goals_count: 2, active_countdown: { id: "c", title: "Exam", target_datetime: inDays(12) },
};
const insight = { key: "habit_days", observation: "You walked on 5 of 7 days.", suggestion: "Walk at 7 today.", basis: "predicted", confidence_percent: 72 };
let api: ReturnType<typeof mockApi>;

beforeEach(() => {
  native.status.mockResolvedValue({ listening: true, enrolled: true, verifyVoice: true });
  api = mockApi({
    "GET /api/v1/today": { body: today }, "GET /api/v1/insights/today": { body: insight },
    "POST /api/v1/insights/feedback": { status: 204 },
  });
});
const open = () => render(
  <MemoryRouter initialEntries={["/home"]}><Routes>
    <Route path="/home" element={<HomeScreen />} /><Route path="/assistant" element={<p>assistant screen</p>} />
  </Routes></MemoryRouter>);

describe("Home", () => {
  it("shows the day's real numbers and the voice status", async () => {
    open();
    expect(await screen.findByText("Finish the resume")).toBeVisible();
    expect(screen.getByText("50%")).toBeVisible();
    expect(screen.getByText("12")).toBeVisible();
    expect(screen.getByText("days until Exam")).toBeVisible();
    expect(await screen.findByText("Hey Ram on / your voice only")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Talk to Ram" }));
    expect(screen.getByText("assistant screen")).toBeVisible();
  });

  it("says how sure an insight is, and learns whether it helped", async () => {
    open();
    expect(await screen.findByText("a pattern, 72% sure")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Not helpful" }));
    expect(await screen.findByText(/Ram will choose better/)).toBeVisible();
    expect(api.calls.at(-1)).toMatchObject({ key: "POST /api/v1/insights/feedback", body: { key: "habit_days", helpful: false } });
  });

  it("is complete without an insight or a voice status, and claims nothing when the server fails", async () => {
    api.routes["GET /api/v1/insights/today"] = { status: 500 };
    api.routes["GET /api/v1/today"] = { status: 500 };
    native.status.mockRejectedValue(new Error("x"));
    open();
    expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.queryByText("LIVE")).toBeNull();
    expect(screen.getByText("RAM CORE")).toBeVisible();
  });
});
