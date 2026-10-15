import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  api,
  clearTokens,
  hasStoredSession,
  refreshAccessToken,
  setTokens,
  ApiError,
} from "@/api/client";

/** Mirrors the backend `UserWithProfile` contract (GET /api/auth/me). */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: string;
  clinicId: string | null;
  accountStatus: string;
  patient?: { id: string } | null;
  physiotherapist?: { id: string; verificationStatus: string } | null;
}

interface LoginResponse {
  message: string;
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

interface MeResponse {
  user: AuthUser;
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const clear = useCallback(() => {
    clearTokens();
    setUser(null);
  }, []);

  /** Load the authenticated user via GET /api/auth/me (refreshing if needed). */
  const loadMe = useCallback(async () => {
    const me = await api.get<MeResponse>("/api/auth/me");
    setUser(me.user);
  }, []);

  // On mount: if a stored session exists, refresh the access token and load /me.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!hasStoredSession()) {
        if (!cancelled) setLoading(false);
        return;
      }
      try {
        const ok = await refreshAccessToken();
        if (!ok) {
          clearTokens();
          if (!cancelled) setLoading(false);
          return;
        }
        if (!cancelled) await loadMe();
      } catch (e) {
        // Session no longer valid -> treat as logged out (no error banner on load).
        if (e instanceof ApiError) clear();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clear, loadMe]);

  const login = useCallback(async (email: string, password: string) => {
    setError(null);
    const res = await api.post<LoginResponse>(
      "/api/auth/login",
      { email, password },
      false, // unauthenticated
    );
    setTokens(res.accessToken, res.refreshToken);
    setUser(res.user);
  }, []);

  const logout = useCallback(async () => {
    const stored = localStorage.getItem("physioflow_refresh_token");
    try {
      await api.post("/api/auth/logout", { refreshToken: stored }, false);
    } catch {
      // Best-effort server logout; local session is cleared regardless.
    }
    clear();
  }, [clear]);

  const refreshUser = useCallback(async () => {
    await loadMe();
  }, [loadMe]);

  const value = useMemo<AuthState>(
    () => ({ user, loading, error, login, logout, refreshUser }),
    [user, loading, error, login, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
