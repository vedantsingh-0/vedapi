import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import { Loading } from "@/components/ProtectedRoute";
import { dashboardFor } from "@/auth/roles";
import { SignIn } from "@/auth/SignIn";

export default function LoginPage() {
  const { user, login, registerPatient, loading, error } = useAuth();
  const from = (useLocation().state as { from?: string } | null)?.from;
  if (loading) return <Loading label="Restoring session…" />;
  // A tab, query parameter or bookmarked URL never grants account permissions.
  if (user) return <Navigate to={dashboardFor(user.role)} replace />;
  return (
    <SignIn
      from={from}
      sessionError={error}
      login={login}
      registerPatient={registerPatient}
    />
  );
}
