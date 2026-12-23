import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { ApiError, apiClient } from "../services/apiClient";
import { deleteAllRecordings } from "../services/callRecorder";
import { userApi } from "../services/domainApi";
import { on, SESSION_ENDED } from "../services/events";
import { clearLastUser, readLastUser, writeLastUser } from "../services/lastUser";
import { forgetVoice, setVoiceAccount } from "../assistant/device";
import { clearNativeNotifications } from "../services/nativeNotifications";
import { clearAuthTokens, getAuthTokens, setAuthTokens } from "../services/tokenStorage";
import { connectWidgets, disconnectWidgets } from "../services/widgetSession";
import type { TokenPair, User } from "../types";

interface AuthContextValue {
  user: User | null;
  /** Who was signed in when the server last answered. Only the assistant uses
   * it: phone commands must not wait for the server. */
  lastUser: User | null;
  /** unreachable: signed in as far as this device knows, but the server
   * couldn't be asked. Not the same as signed out. */
  status: "loading" | "authenticated" | "unauthenticated" | "unreachable";
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  logoutEverywhere: () => Promise<void>;
  deleteAccount: (password: string) => Promise<void>;
  refreshCurrentUser: () => Promise<void>;
  setUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** Wipes what this device holds for the account. Every step runs even if an
 * earlier one fails. */
async function forgetDevice(): Promise<void> {
  await Promise.allSettled([clearAuthTokens(), disconnectWidgets(), clearNativeNotifications(), setVoiceAccount(null), clearLastUser()]);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [lastUser, setLastUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthContextValue["status"]>("loading");

  const refreshCurrentUser = useCallback(async () => {
    try {
      setUser(await apiClient.get<User>("/api/v1/users/me"));
      setStatus("authenticated");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setUser(null);
        setStatus("unauthenticated");
      } else {
        setStatus("unreachable");
      }
    }
  }, []);

  const signedOut = useCallback(async () => {
    await forgetDevice();
    setUser(null);
    setLastUser(null);
    setStatus("unauthenticated");
  }, []);

  useEffect(() => {
    void (async () => {
      if (!(await getAuthTokens())) return setStatus("unauthenticated");
      setLastUser(await readLastUser());
      await refreshCurrentUser();
    })();
  }, [refreshCurrentUser]);

  useEffect(() => {
    if (user) void writeLastUser(user);
  }, [user]);

  useEffect(() => on(SESSION_ENDED, () => void signedOut()), [signedOut]);

  async function login(email: string, password: string) {
    const tokens = await apiClient.post<TokenPair>("/api/v1/auth/login", { email, password }, { auth: false });
    // Anything left from a previous account goes before the new one starts.
    await forgetDevice();
    await setAuthTokens({ accessToken: tokens.access_token, refreshToken: tokens.refresh_token });
    const current = await apiClient.get<User>("/api/v1/users/me");
    // Widgets are a convenience: failing to connect them must not block sign-in.
    // The next app start tries again.
    await connectWidgets(current.id, { fresh: true }).catch(() => undefined);
    setUser(current);
    setStatus("authenticated");
  }

  async function register(email: string, password: string) {
    await apiClient.post("/api/v1/auth/register", { email, password }, { auth: false });
    await login(email, password);
  }

  async function logout() {
    // Offline, the server session lives on until it expires, but this device
    // forgets it either way.
    await apiClient.post("/api/v1/auth/logout").catch(() => undefined);
    await signedOut();
  }

  async function logoutEverywhere() {
    await userApi.logoutEverywhere();
    await signedOut();
  }

  async function deleteAccount(password: string) {
    const owner = user?.id;
    await userApi.deleteAccount(password);
    if (owner) await Promise.allSettled([deleteAllRecordings(owner), forgetVoice(owner)]);
    await signedOut();
  }

  return (
    <AuthContext.Provider
      value={{ user, lastUser, status, login, register, logout, logoutEverywhere, deleteAccount, refreshCurrentUser, setUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}
