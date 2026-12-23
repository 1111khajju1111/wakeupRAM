import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi, signIn } from "../test/api";
import { ApiError, apiClient, NetworkError } from "./apiClient";
import { DATA_CHANGED, on, SESSION_ENDED } from "./events";
import { getAuthTokens } from "./tokenStorage";

const fresh = { body: { access_token: "a2", refresh_token: "r2" } };

describe("apiClient", () => {
  beforeEach(() => {
    localStorage.clear();
    signIn();
  });

  it("refreshes once for many simultaneous 401s, then retries each", async () => {
    const api = mockApi({ "POST /api/v1/auth/refresh": fresh });
    const guarded = () =>
      api.calls.at(-1)!.headers.get("Authorization") === "Bearer a2" ? { body: { ok: true } } : { status: 401 };
    api.routes["GET /one"] = guarded;
    api.routes["GET /two"] = guarded;

    const results = await Promise.all([apiClient.get("/one"), apiClient.get("/two"), apiClient.get("/one")]);

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(api.count("POST /api/v1/auth/refresh")).toBe(1); // refresh tokens are single-use
    expect(await getAuthTokens()).toEqual({ accessToken: "a2", refreshToken: "r2" });
  });

  it("ends the session when the server refuses the refresh", async () => {
    mockApi({ "GET /x": { status: 401 }, "POST /api/v1/auth/refresh": { status: 401 } });
    const ended = vi.fn();
    const stop = on(SESSION_ENDED, ended);
    await expect(apiClient.get("/x")).rejects.toMatchObject({ status: 401 });
    stop();
    expect(ended).toHaveBeenCalledOnce();
    expect(await getAuthTokens()).toBeNull();
  });

  it.each([
    ["the connection drops", new Error("offline")],
    ["the server is restarting", { status: 503 }],
  ])("keeps the user signed in when %s during a refresh", async (_, reply) => {
    mockApi({ "GET /x": { status: 401 }, "POST /api/v1/auth/refresh": reply });
    await expect(apiClient.get("/x")).rejects.toThrow();
    expect(await getAuthTokens()).not.toBeNull();
  });

  it("does not retry forever when the new token is refused too", async () => {
    const api = mockApi({ "GET /x": { status: 401 }, "POST /api/v1/auth/refresh": fresh });
    await expect(apiClient.get("/x")).rejects.toBeInstanceOf(ApiError);
    expect(api.count("GET /x")).toBe(2);
  });

  it("tells being offline apart from a server error", async () => {
    mockApi({ "GET /down": new Error("x"), "GET /broken": { status: 500 } });
    await expect(apiClient.get("/down")).rejects.toBeInstanceOf(NetworkError);
    await expect(apiClient.get("/broken")).rejects.toBeInstanceOf(ApiError);
  });

  it("announces successful changes, not reads or failures", async () => {
    mockApi({ "GET /a": {}, "POST /a": {}, "POST /b": { status: 500 } });
    const changed = vi.fn();
    const stop = on(DATA_CHANGED, changed);
    await apiClient.get("/a");
    await apiClient.post("/a", { x: 1 });
    await apiClient.post("/b").catch(() => undefined);
    stop();
    expect(changed.mock.calls).toEqual([["/a"]]);
  });
});
