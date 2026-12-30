import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, LockKeyhole, Mail, LogOut } from "lucide-react";
import { useAuth } from "@/auth/useAuth";
import { dashboardFor } from "@/auth/roles";
import { Loading } from "@/components/ProtectedRoute";
import { ApiError } from "@/api/client";
import { Brand } from "@/admin/Brand";
import { ReviewDesk } from "@/admin/ReviewDesk";
import "@/visits/vedapi.css";
import "@/auth/signin.css";
import "@/admin/admin.css";

export default function AdminPage() {
  const { user, loading, login, logout, error } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    document.title = "Vedapi | Administration";
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      await login(
        String(data.get("email")).trim(),
        String(data.get("password")),
      );
    } catch (err) {
      setMessage(
        err instanceof ApiError
          ? err.message
          : "Could not connect. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function switchAccount() {
    setBusy(true);
    setMessage("");
    try {
      await logout();
    } finally {
      setBusy(false);
    }
  }
  if (loading) return <Loading label="Restoring session…" />;
  if (user?.role === "PLATFORM_ADMIN")
    return (
      <ReviewDesk
        key={user.id}
        user={user}
        logout={switchAccount}
        busy={busy}
      />
    );
  return (
    <main className="vedapi vd-auth">
      <section className="vd-photo">
        <Brand />
        <div className="vd-line">
          <h2>
            Physiotherapist
            <br />
            applications
          </h2>
          <p>
            Review qualifications and registration details before approving
            access.
          </p>
        </div>
      </section>
      <section className="vd-right">
        <Link
          className="vd-back"
          to={user ? dashboardFor(user.role) : "/login"}
        >
          <ArrowLeft />
          {user ? "Back to my dashboard" : "Patient or physiotherapist sign in"}
        </Link>
        <div className="vd-box">
          <h1>Admin sign in</h1>
          {user ? (
            <>
              <p>
                You’re signed in as {user.email}. This account does not have
                admin access.
              </p>
              <button
                className="primary"
                type="button"
                disabled={busy}
                onClick={switchAccount}
              >
                <LogOut /> Sign out and switch account
              </button>
            </>
          ) : (
            <>
              <p>Use your Vedapi administrator account.</p>
              <form onSubmit={submit}>
                <fieldset disabled={busy}>
                  <label>
                    Email address
                    <span className="vd-input">
                      <Mail />
                      <input
                        type="email"
                        required
                        autoComplete="username"
                        name="email"
                      />
                    </span>
                  </label>
                  <label>
                    Password
                    <span className="vd-input">
                      <LockKeyhole />
                      <input
                        type="password"
                        required
                        autoComplete="current-password"
                        name="password"
                      />
                    </span>
                  </label>
                </fieldset>
                {(message || error) && (
                  <p role="alert" className="admin-error">
                    {message || error}
                  </p>
                )}
                <button type="submit" className="primary" disabled={busy}>
                  {busy ? "Signing in…" : "Sign in"} <ArrowRight />
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
