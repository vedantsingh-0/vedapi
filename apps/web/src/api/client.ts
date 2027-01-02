/**
 * Minimal API client for the Vedapi backend.
 *
 * - Uses the existing Vite `/api` proxy (relative URLs, no base-URL config).
 * - Attaches the access token to authenticated requests.
 * - Surfaces backend errors as a typed `ApiError` with the contract's
 *   `{ error: { code, message, details } }` shape.
 * - Refreshes the access token via `POST /api/auth/session/:sessionId/refresh` (the ONLY refresh
 *   contract the backend exposes) and retries the original request exactly once
 *   to avoid infinite refresh loops. Refresh itself uses raw fetch so it can
 *   never recurse.
 * - Never logs tokens.
 */

// Each tab owns its session. Never import the previous browser-wide login:
// the last user to sign in may not be the user who opened this tab.
export const staffPortal =
  typeof window !== "undefined" &&
  /^\/(staff|admin|receptionist)\/?$/i.test(window.location.pathname);
const SESSION_KEY = staffPortal
  ? "vedapi_staff_session_id"
  : "vedapi_tab_session_id";
if (typeof window !== "undefined") {
  try {
    sessionStorage.removeItem("vedapi_staff_refresh_token");
    sessionStorage.removeItem("vedapi_tab_refresh_token");
    window.localStorage.removeItem("physioflow_refresh_token");
  } catch {
    // Browsers can disallow persistent storage. It is not needed for sign-in.
  }
}
function sessionPath(id: string) {
  return "/api/auth/session/" + encodeURIComponent(id);
}
export async function closeSession(id: string) {
  if (renewing?.token === id) await renewing.promise.catch(() => false);
  await api.post(sessionPath(id) + "/logout", {}, false);
}
function storage() {
  return sessionStorage;
}
export function storedSessionId() {
  return storage().getItem(SESSION_KEY);
}

/** In-memory access token (not persisted to avoid exposing it on disk/XSS reads). */
let generation = 0;
let accessToken: string | null = null;
let renewing: { token: string; promise: Promise<boolean> } | null = null;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function persistSessionId(sessionId: string): void {
  storage().setItem(SESSION_KEY, sessionId);
}

export function setTokens(access: string, sessionId: string): void {
  persistSessionId(sessionId);
  generation++;
  accessToken = access;
}

export function clearTokens(): void {
  generation++;
  accessToken = null;
  storage().removeItem(SESSION_KEY);
}

/** True when a session selector is present (used to decide if a session exists). */
export function hasStoredSession(): boolean {
  return storage().getItem(SESSION_KEY) !== null;
}

/**
 * Refresh the access token using the backend contract:
 * POST /api/auth/session/:sessionId/refresh  body {}  -> { accessToken, sessionId }.
 *
 * Uses raw fetch (never `request`) so it cannot trigger another refresh loop.
 * Returns false for a revoked session; transient failures can be retried.
 */
export async function refreshAccessToken(): Promise<boolean> {
  const sessionId = storage().getItem(SESSION_KEY);
  if (!sessionId) return false;
  if (renewing?.token === sessionId) return renewing.promise;
  // Only coalesce refreshes in this tab. Other tabs have independent sessions.
  const promise = rotate(sessionId);
  renewing = { token: sessionId, promise };
  try {
    return await promise;
  } finally {
    if (renewing?.promise === promise) renewing = null;
  }
}
async function rotate(sessionId: string): Promise<boolean> {
  try {
    const res = await fetch(
      sessionPath(sessionId) + (staffPortal ? "/staff/refresh" : "/refresh"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        credentials: "same-origin",
        signal: AbortSignal.timeout(20000),
      },
    );

    const data = (await res.json()) as {
      error?: { code?: string };
      accessToken?: string;
      sessionId?: string;
    };
    if (
      !res.ok &&
      [
        "ACCOUNT_SUSPENDED",
        "INVALID_REFRESH_TOKEN",
        "USER_NOT_FOUND",
        "ACCOUNT_DISABLED",
        "NOT_VERIFIED",
      ].includes(data.error?.code ?? "")
    )
      return false;
    if (!res.ok || !data.accessToken || data.sessionId !== sessionId)
      throw new Error();

    // A response that arrived after sign-out or a different sign-in must not restore the old account.
    if (storage().getItem(SESSION_KEY) !== sessionId) return false;
    accessToken = data.accessToken;

    return true;
  } catch {
    throw new ApiError(
      503,
      "SESSION_RETRY",
      "Could not reconnect. Check your connection and try again.",
    );
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Set false for unauthenticated endpoints (login/refresh). */
  auth?: boolean;
  idempotencyKey?: string;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
  isRetry = false,
): Promise<T> {
  const original = accessToken;
  const session = generation;
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.idempotencyKey)
    headers["Idempotency-Key"] = options.idempotencyKey;
  if ((options.auth ?? true) && accessToken)
    headers["Authorization"] = `Bearer ${accessToken}`;

  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if ((options.auth ?? true) && session !== generation)
    throw new ApiError(
      401,
      "SESSION_CHANGED",
      "Account changed. Please try again.",
    );

  // On an authenticated 401, try ONE refresh + ONE retry (no infinite loops).
  if (res.status === 401 && !isRetry && (options.auth ?? true)) {
    if (original !== accessToken && accessToken)
      return request<T>(path, options, true);
    const stored = storage().getItem(SESSION_KEY);
    const refreshed = await refreshAccessToken();
    if (refreshed) return request<T>(path, options, true);
    if (stored === storage().getItem(SESSION_KEY)) {
      clearTokens();
      window.dispatchEvent(new Event("vedapi:session-expired"));
    }
    throw new ApiError(
      401,
      "SESSION_EXPIRED",
      "Your session has expired. Please sign in again.",
    );
  }

  if (res.status === 204) return undefined as T;

  const payload = (await res.json().catch(() => null)) as {
    error?: { code?: string; message?: string; details?: unknown };
  } | null;

  if (!res.ok) {
    const code = payload?.error?.code ?? "UNKNOWN_ERROR";
    const message = payload?.error?.message ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, code, message, payload?.error?.details);
  }

  return payload as T;
}

export const api = {
  get: <T>(path: string, auth = true) =>
    request<T>(path, { method: "GET", auth }),
  post: <T>(
    path: string,
    body?: unknown,
    auth = true,
    idempotencyKey?: string,
  ) => request<T>(path, { method: "POST", body, auth, idempotencyKey }),
  book: <T>(body: object, idempotencyKey: string) =>
    request<T>("/api/bookings", { method: "POST", body, idempotencyKey }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body }),
  del: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
