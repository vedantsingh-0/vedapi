/**
 * Minimal API client for the PhysioFlow backend.
 *
 * - Uses the existing Vite `/api` proxy (relative URLs, no base-URL config).
 * - Attaches the access token to authenticated requests.
 * - Surfaces backend errors as a typed `ApiError` with the contract's
 *   `{ error: { code, message, details } }` shape.
 * - Refreshes the access token via `POST /api/auth/refresh` (the ONLY refresh
 *   contract the backend exposes) and retries the original request exactly once
 *   to avoid infinite refresh loops. Refresh itself uses raw fetch so it can
 *   never recurse.
 * - Never logs tokens.
 */

const REFRESH_KEY = "physioflow_refresh_token";

/** In-memory access token (not persisted to avoid exposing it on disk/XSS reads). */
let accessToken: string | null = null;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function persistRefresh(refreshToken: string): void {
  localStorage.setItem(REFRESH_KEY, refreshToken);
}

export function setTokens(access: string, refresh: string): void {
  accessToken = access;
  persistRefresh(refresh);
}

export function clearTokens(): void {
  accessToken = null;
  localStorage.removeItem(REFRESH_KEY);
}

/** True when a refresh token is present (used to decide if a session exists). */
export function hasStoredSession(): boolean {
  return localStorage.getItem(REFRESH_KEY) !== null;
}

/**
 * Refresh the access token using the backend contract:
 * POST /api/auth/refresh  body { refreshToken }  -> { accessToken, refreshToken }.
 *
 * Uses raw fetch (never `request`) so it cannot trigger another refresh loop.
 * Returns false on any failure and never throws.
 */
export async function refreshAccessToken(): Promise<boolean> {
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!refreshToken) return false;

  try {
    const res = await fetch("/api/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return false;

    const data = (await res.json()) as {
      accessToken?: string;
      refreshToken?: string;
    };
    if (!data.accessToken || !data.refreshToken) return false;

    accessToken = data.accessToken;
    persistRefresh(data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Set false for unauthenticated endpoints (login/refresh). */
  auth?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}, isRetry = false): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if ((options.auth ?? true) && accessToken) headers["Authorization"] = `Bearer ${accessToken}`;

  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  // On an authenticated 401, try ONE refresh + ONE retry (no infinite loops).
  if (res.status === 401 && !isRetry && (options.auth ?? true)) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return request<T>(path, options, true);
    clearTokens();
    throw new ApiError(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
  }

  if (res.status === 204) return undefined as T;

  const payload = (await res.json().catch(() => null)) as
    | { error?: { code?: string; message?: string; details?: unknown } }
    | null;

  if (!res.ok) {
    const code = payload?.error?.code ?? "UNKNOWN_ERROR";
    const message = payload?.error?.message ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, code, message, payload?.error?.details);
  }

  return payload as T;
}

export const api = {
  get: <T,>(path: string) => request<T>(path, { method: "GET" }),
  post: <T,>(path: string, body?: unknown, auth = true) =>
    request<T>(path, { method: "POST", body, auth }),
  patch: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body }),
  del: <T,>(path: string) => request<T>(path, { method: "DELETE" }),
};
