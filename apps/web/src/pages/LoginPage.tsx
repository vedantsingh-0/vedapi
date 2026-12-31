import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import { Loading } from "@/components/ProtectedRoute";
import { dashboardFor } from "@/auth/roles";
import { SignIn } from "@/auth/SignIn";
import { RoleNotice } from "@/auth/RoleNotice";

export default function LoginPage() {
  const { user, login, loginWithOtp, registerPatient, loading, error } =
    useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const requested = new URLSearchParams(location.search)
    .get("role")
    ?.toUpperCase();
  if (loading) return <Loading label="Restoring session…" />;
  // A tab, query parameter or bookmarked URL never grants account permissions.
  if (user) {
    if (
      (requested === "PATIENT" || requested === "PHYSIOTHERAPIST") &&
      (user.role === "PATIENT" || user.role === "PHYSIOTHERAPIST") &&
      requested !== user.role
    ) {
      return <RoleNotice current={user.role} requested={requested} />;
    }
    return <Navigate to={dashboardFor(user.role)} replace />;
  }
  return (
    <SignIn
      from={from}
      sessionError={error}
      login={login}
      loginWithOtp={loginWithOtp}
      registerPatient={registerPatient}
    />
  );
}
