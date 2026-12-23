/**
 * Fetch wrapper: base URL, bearer token, one refresh-and-retry on 401.
 *
 * Refresh tokens are single-use, so concurrent 401s must share one refresh
 * call. And only the server's refusal ends a session: a dropped connection
 * while refreshing must not sign anyone out.
 */
import { API_BASE_URL } from "./config";
import { DATA_CHANGED, emit, SESSION_ENDED } from "./events";
import { clearAuthTokens, getAuthTokens, setAuthTokens } from "./tokenStorage";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** The server couldn't be reached at all. */
export class NetworkError extends Error {
  constructor() {
    super("Network request failed");
    this.name = "NetworkError";
  }
}

interface RequestOptions extends Omit<RequestInit, "body" | "method"> {
  auth?: boolean;
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_BASE_URL}${path}`, init);
  } catch {
    throw new NetworkError();
  }
}

async function authorizedFetch(
  method: string,
  path: string,
  body: unknown,
  { auth = true, headers, ...rest }: RequestOptions,
): Promise<Response> {
  const binary = body instanceof Blob;
  const attempt = async (): Promise<[Response, string | undefined]> => {
    const finalHeaders = new Headers(headers);
    if (body !== undefined) finalHeaders.set("Content-Type", binary ? body.type : "application/json");
    const token = auth ? (await getAuthTokens())?.accessToken : undefined;
    if (token) finalHeaders.set("Authorization", `Bearer ${token}`);
    const response = await send(path, {
      ...rest,
      method,
      headers: finalHeaders,
      body: body === undefined || binary ? body : JSON.stringify(body),
    });
    return [response, token];
  };

  let [response, usedToken] = await attempt();
  if (response.status === 401 && auth && usedToken && (await refreshSession(usedToken))) {
    [response, usedToken] = await attempt();
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const detail = typeof payload.detail === "string" ? payload.detail : "Request failed";
    throw new ApiError(response.status, detail);
  }
  if (method !== "GET" && auth) emit(DATA_CHANGED, path);
  return response;
}

let refreshing: Promise<boolean> | null = null;

/** True when there is a newer access token to retry with. */
function refreshSession(rejectedToken: string): Promise<boolean> {
  refreshing ??= (async () => {
    const tokens = await getAuthTokens();
    if (!tokens) return false;
    if (tokens.accessToken !== rejectedToken) return true; // already refreshed meanwhile

    const response = await send("/api/v1/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: tokens.refreshToken }),
    });
    if (response.status === 401) {
      await clearAuthTokens();
      emit(SESSION_ENDED);
      return false;
    }
    if (!response.ok) throw new ApiError(response.status, "Request failed");
    const body = await response.json();
    await setAuthTokens({ accessToken: body.access_token, refreshToken: body.refresh_token });
    return true;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function json<T>(response: Promise<Response>): Promise<T> {
  const settled = await response;
  return settled.status === 204 ? (undefined as T) : ((await settled.json()) as T);
}

export const apiClient = {
  get: <T>(path: string, options: RequestOptions = {}) =>
    json<T>(authorizedFetch("GET", path, undefined, options)),
  post: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    json<T>(authorizedFetch("POST", path, body, options)),
  patch: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    json<T>(authorizedFetch("PATCH", path, body, options)),
  delete: <T>(path: string, options: RequestOptions = {}) =>
    json<T>(authorizedFetch("DELETE", path, undefined, options)),
  postForBlob: async (path: string, body: unknown, options: RequestOptions = {}): Promise<Blob> =>
    (await authorizedFetch("POST", path, body, options)).blob(),
};
