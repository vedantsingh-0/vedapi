import { identity } from "./identity";
import type { PortalRole } from "./roles";
import { AuthContext, type AuthState } from "./useAuth";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  authPath,
  storedRefresh,
  clearTokens,
  hasStoredSession,
  refreshAccessToken,
  setTokens,
  ApiError,
} from "@/api/client";

/** Mirrors the backend `UserWithProfile` contract (GET /api/auth/me). */
export interface AuthUser {
  id: string;
  email: string | null;
  phone?: string | null;
  name: string;
  role: string;
  clinicId: string | null;
  accountStatus: string;
  patient?: { id: string } | null;
  physiotherapist?: {
    id: string;
    verificationStatus: string;
    licenseNumber?: string | null;
  } | null;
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [restoreFailed, setRestoreFailed] = useState(false);
  const clear = useCallback(() => {
    clearTokens();
    setUser(null);
  }, []);

  useEffect(() => {
    function expired() {
      setUser(null);
      setError("Your session expired. Please sign in again.");
    }
    window.addEventListener("vedapi:session-expired", expired);
    return () => window.removeEventListener("vedapi:session-expired", expired);
  }, []);

  /** Load the authenticated user via GET /api/auth/me (refreshing if needed). */
  const loadMe = useCallback(async () => {
    const me = await api.get<MeResponse>("/api/auth/me");
    if (hasStoredSession() && me.user?.id) setUser(me.user);
    else if (hasStoredSession()) throw new Error("Missing session profile");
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
        if (cancelled) return;
        if (!ok) {
          clearTokens();
          if (!cancelled) setLoading(false);
          return;
        }
        if (!cancelled) await loadMe();
      } catch (e) {
        if (cancelled) return;
        if (
          e instanceof ApiError &&
          [
            "SESSION_EXPIRED",
            "USER_NOT_FOUND",
            "NOT_VERIFIED",
            "ADMIN_ACCESS_REVOKED",
            "STAFF_ACCESS_REVOKED",
          ].includes(e.code)
        )
          clear();
        else setRestoreFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clear, loadMe]);

  const openSession = useCallback((res: LoginResponse) => {
    setTokens(res.accessToken, res.refreshToken);
    setUser(res.user);
  }, []);

  const login = useCallback(
    async (contact: string, password: string, expectedRole?: PortalRole) => {
      setError(null);
      const res = await api.post<LoginResponse>(
        authPath + "/login",
        { ...identity(contact), password, expectedRole },
        false, // unauthenticated
      );
      openSession(res);
    },
    [openSession],
  );

  const loginWithOtp = useCallback(
    async (contact: string, proof: string, expectedRole: PortalRole) => {
      setError(null);
      const res = await api.post<LoginResponse>(
        contact.includes("@")
          ? "/api/auth/email-login"
          : "/api/auth/phone-login",
        { ...identity(contact, proof), expectedRole },
        false,
      );
      openSession(res);
    },
    [openSession],
  );

  const registerPatient = useCallback(
    async (
      name: string,
      contact: string,
      password: string,
      referralCode?: string,
      code?: string,
    ) => {
      const result = await api.post<LoginResponse>(
        "/api/auth/register",
        {
          name,
          ...identity(contact, code),
          password,
          role: "PATIENT",
          referralCode,
        },
        false,
      );
      setTokens(result.accessToken, result.refreshToken);
      // Registration returns the account before its linked profile is loaded.
      await loadMe();
    },
    [loadMe],
  );

  const logout = useCallback(async () => {
    const stored = storedRefresh();
    clear();
    try {
      await api.post("/api/auth/logout", { refreshToken: stored }, false);
    } catch {
      // Best-effort server logout; local session is cleared regardless.
    }
  }, [clear]);

  const refreshUser = useCallback(async () => {
    await loadMe();
  }, [loadMe]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      error,
      login,
      loginWithOtp,
      registerPatient,
      logout,
      refreshUser,
    }),
    [
      user,
      loading,
      error,
      login,
      loginWithOtp,
      registerPatient,
      logout,
      refreshUser,
    ],
  );

  if (restoreFailed)
    return (
      <main className="vedapi vd-auth">
        <section className="vd-right">
          <div className="vd-box">
            <h1>Couldn’t restore your session</h1>
            <p>
              Check your connection and retry. If prompted, enter the staging
              password again.
            </p>
            <button
              className="primary"
              onClick={() => window.location.reload()}
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => {
                void logout();
                setRestoreFailed(false);
              }}
            >
              Sign out
            </button>
          </div>
        </section>
      </main>
    );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
