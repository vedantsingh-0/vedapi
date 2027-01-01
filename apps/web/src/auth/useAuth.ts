import { createContext, useContext } from "react";
import type { AuthUser } from "./context";
import type { PortalRole } from "./roles";

export interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  login: (
    contact: string,
    password: string,
    expectedRole?: PortalRole,
  ) => Promise<void>;
  loginWithOtp: (
    contact: string,
    proof: string,
    expectedRole: PortalRole,
  ) => Promise<void>;
  registerPatient: (
    name: string,
    contact: string,
    password: string,
    referralCode: string | undefined,
    code: string,
  ) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthState | undefined>(undefined);

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
