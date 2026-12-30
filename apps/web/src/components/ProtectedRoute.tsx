import { Navigate, useLocation } from "react-router-dom";
import { dashboardFor, loginFor } from "@/auth/roles";
import { RoleNotice } from "@/auth/RoleNotice";
import { useAuth } from "@/auth/useAuth";

/** Full-page loading indicator while the session is being restored. */
export function Loading({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex min-h-[40vh] items-center justify-center">
      <div className="flex items-center gap-3 text-gray-600">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-blue-600" />
        <span className="text-sm">{label}</span>
      </div>
    </div>
  );
}

/**
 * Route guard:
 *  - while the session is loading, show a spinner;
 *  - unauthenticated users are redirected to /login;
 *  - optionally require an exact role (role-based routing).
 */
export function ProtectedRoute({
  children,
  role,
}: {
  children: React.ReactNode;
  role?: string;
}) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <Loading label="Restoring session..." />;

  if (!user) {
    // Not signed in -> send to login, remembering where they wanted to go.
    const destination =
      role === "PATIENT" || role === "PHYSIOTHERAPIST"
        ? loginFor(role)
        : "/login";
    return (
      <Navigate to={destination} replace state={{ from: location.pathname }} />
    );
  }

  if (role && user.role !== role) {
    if (
      (role === "PATIENT" || role === "PHYSIOTHERAPIST") &&
      (user.role === "PATIENT" || user.role === "PHYSIOTHERAPIST")
    ) {
      return <RoleNotice current={user.role} requested={role} />;
    }
    return <Navigate to={dashboardFor(user.role)} replace />;
  }

  return <>{children}</>;
}
