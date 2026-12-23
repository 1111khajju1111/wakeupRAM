import { describe, expect, it, vi, beforeEach } from "vitest";

// Capacitor's Preferences plugin has no browser-DOM implementation to run
// against in jsdom, so it's mocked with a simple in-memory Map standing in
// for native storage. This tests tokenStorage's own contract (round-trip,
// null-on-missing, and — importantly — that clearing it actually removes
// the value rather than leaving stale tokens behind).
const store = new Map<string, string>();

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: store.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      store.set(key, value);
    }),
    remove: vi.fn(async ({ key }: { key: string }) => {
      store.delete(key);
    }),
  },
}));

const phone = vi.hoisted(() => ({ android: false, broken: false, values: new Map<string, string>() }));
vi.mock("./native", () => ({
  isAndroid: () => phone.android,
  SecureStore: {
    get: async ({ key }: { key: string }) => ({ value: phone.values.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => {
      if (phone.broken) throw new Error("keystore");
      phone.values.set(key, value);
    },
    remove: async ({ key }: { key: string }) => void phone.values.delete(key),
  },
}));

import { getAuthTokens, setAuthTokens, clearAuthTokens } from "./tokenStorage";

describe("tokenStorage", () => {
  beforeEach(() => {
    store.clear();
    Object.assign(phone, { android: false, broken: false });
    phone.values.clear();
  });

  it("returns null when nothing has been stored yet", async () => {
    await expect(getAuthTokens()).resolves.toBeNull();
  });

  it("round-trips a stored token pair", async () => {
    await setAuthTokens({ accessToken: "access-123", refreshToken: "refresh-456" });
    await expect(getAuthTokens()).resolves.toEqual({
      accessToken: "access-123",
      refreshToken: "refresh-456",
    });
  });

  it("clears tokens so a logged-out session never reuses a stale token", async () => {
    await setAuthTokens({ accessToken: "access-123", refreshToken: "refresh-456" });
    await clearAuthTokens();
    await expect(getAuthTokens()).resolves.toBeNull();
  });

  it("treats corrupted stored JSON as absent rather than throwing", async () => {
    store.set("wake_up_ram.auth_tokens", "{not-valid-json");
    await expect(getAuthTokens()).resolves.toBeNull();
  });

  describe("on Android", () => {
    const KEY = "wake_up_ram.auth_tokens";
    const tokens = { accessToken: "a", refreshToken: "r" };
    beforeEach(() => { phone.android = true; });

    it("moves the tokens 1.1 kept in plain storage, so an update doesn't sign anyone out", async () => {
      store.set(KEY, JSON.stringify(tokens));
      await expect(getAuthTokens()).resolves.toEqual(tokens);
      expect(store.has(KEY)).toBe(false);
      expect(phone.values.has(KEY)).toBe(true);
      await clearAuthTokens();
      await expect(getAuthTokens()).resolves.toBeNull();
    });

    it("still signs in when the phone's keystore is broken", async () => {
      phone.broken = true;
      await setAuthTokens(tokens);
      await expect(getAuthTokens()).resolves.toEqual(tokens);
    });
  });
});
