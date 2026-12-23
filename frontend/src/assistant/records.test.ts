/** What is saved by voice is saved once, even over a bad connection. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi, signIn } from "../test/api";
import { OfflineError } from "./engine";
import { serverRecords } from "./records";
import { finishTiming, noteTiming, startTiming, timingSummary } from "./timings";

beforeEach(() => { localStorage.clear(); signIn(); vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 }); return () => vi.useRealTimers(); });

const TASK = "POST /api/v1/tasks";
const keys = (api: ReturnType<typeof mockApi>) => api.calls.map((call) => call.headers.get("Idempotency-Key"));

describe("saving by voice", () => {
  it("tries once more with the same key when the connection drops", async () => {
    let tries = 0;
    const api = mockApi({ [TASK]: () => (++tries === 1 ? new Error("dropped") : { status: 201, body: { id: "t" } }) });
    await serverRecords().createTask("Call the bank", 0);
    expect(api.count(TASK)).toBe(2);
    expect(keys(api)[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys(api)[1]).toBe(keys(api)[0]);
  });

  it("gives up after that, and a second command gets its own key", async () => {
    const api = mockApi({ [TASK]: new Error("dropped") });
    await expect(serverRecords().createTask("A", 0)).rejects.toBeInstanceOf(OfflineError);
    expect(api.count(TASK)).toBe(2);
    api.routes[TASK] = { status: 201, body: {} };
    await serverRecords().createTask("A", 0);
    expect(keys(api)[2]).not.toBe(keys(api)[0]);
  });

  it("doesn't repeat what the server refused", async () => {
    const api = mockApi({ [TASK]: { status: 422, body: { detail: "no" } } });
    await expect(serverRecords().createTask("A", 0)).rejects.toThrow();
    expect(api.count(TASK)).toBe(1);
  });
});

describe("measured speed", () => {
  it("keeps the first value of each step, per command", () => {
    expect(timingSummary()).toEqual([]);
    for (const words of [300, 900, 500]) {
      startTiming();
      noteTiming({ words, voiceCheck: undefined });
      noteTiming({ words: 5000 }); // the answer to a question
      finishTiming();
    }
    expect(timingSummary()).toEqual([{ step: "words", median: 500, slowest: 900, count: 3 }]);
  });
});
