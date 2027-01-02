import { useEffect, useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, LockKeyhole, Mail, LogOut } from "lucide-react";
import { useAuth } from "@/auth/useAuth";
import { dashboardFor } from "@/auth/roles";
import { Loading } from "@/components/ProtectedRoute";
import { api, ApiError } from "@/api/client";
import { Brand } from "@/admin/Brand";
import { Reception } from "@/admin/Reception";
import { ReviewDesk } from "@/admin/ReviewDesk";
import "@/visits/vedapi.css";
import "@/auth/signin.css";
import "@/admin/admin.css";

export default function AdminPage({
  reception = false,
  staff = false,
}: {
  reception?: boolean;
  staff?: boolean;
}) {
  const { user, loading, staffLogin, logout, error } = useAuth();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    document.title = staff
      ? "Vedapi | Staff"
      : reception
        ? "Vedapi | Receptionist"
        : "Vedapi | Administration";
  }, [reception, staff]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      if (!sent) {
        await api.post(
          "/api/auth/staff/email-code",
          {
            email: String(data.get("email")).trim(),
            password: String(data.get("password")),
          },
          false,
        );
        setSent(true);
        return;
      }
      await staffLogin(
        String(data.get("email")).trim(),
        String(data.get("password")),
        String(data.get("emailCode")),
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
  if (staff && user && ["RECEPTIONIST", "PLATFORM_ADMIN"].includes(user.role))
    return <Navigate to={dashboardFor(user.role)} replace />;
  if (
    reception &&
    user &&
    ["RECEPTIONIST", "PLATFORM_ADMIN"].includes(user.role)
  )
    return (
      <Reception key={user.id} user={user} logout={switchAccount} busy={busy} />
    );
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
          {staff ? (
            <>
              <h2>Staff workspace</h2>
              <p>
                Use your assigned account to manage applications or patient
                callbacks.
              </p>
            </>
          ) : reception ? (
            <>
              <h2>Intro calls</h2>
              <p>
                Check the callback queue and agree on a time with each patient.
              </p>
            </>
          ) : (
            <>
              <h2>
                Physiotherapist
                <br />
                applications
              </h2>
              <p>
                Review qualifications and registration details before approving
                access.
              </p>
            </>
          )}
        </div>
      </section>
      <section className="vd-right">
        <a className="vd-back" href={user ? dashboardFor(user.role) : "/login"}>
          <ArrowLeft />
          {user ? "Back to my dashboard" : "Patient or physiotherapist sign in"}
        </a>
        <div className="vd-box">
          <h1>
            {staff ? "Staff" : reception ? "Receptionist" : "Admin"} sign in
          </h1>
          {user ? (
            <>
              <p>
                You’re signed in as {user.phone ?? user.email}. This account
                does not have {reception ? "receptionist" : "admin"} access.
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
              <p>
                Use your Vedapi{" "}
                {reception || staff
                  ? "receptionist or administrator"
                  : "administrator"}{" "}
                account.
              </p>
              <form onSubmit={submit}>
                <fieldset disabled={busy}>
                  <label>
                    Email address
                    <span className="vd-input">
                      <Mail />
                      <input
                        type="email"
                        readOnly={sent}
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
                        readOnly={sent}
                        required
                        autoComplete="current-password"
                        name="password"
                      />
                    </span>
                  </label>
                  {sent && (
                    <>
                      <p role="status">
                        Check your staff email. The code expires in 10 minutes.
                      </p>
                      <label>
                        Email code
                        <span className="vd-input">
                          <Mail />
                          <input
                            name="emailCode"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            required
                          />
                        </span>
                      </label>
                      <button
                        type="button"
                        className="ws-link"
                        onClick={() => {
                          setSent(false);
                          setMessage("");
                        }}
                      >
                        Change details or request another code
                      </button>
                    </>
                  )}
                </fieldset>
                {(message || error) && (
                  <p role="alert" className="admin-error">
                    {message || error}
                  </p>
                )}
                <button type="submit" className="primary" disabled={busy}>
                  {busy
                    ? "Please wait…"
                    : sent
                      ? "Verify and sign in"
                      : "Send email code"}{" "}
                  <ArrowRight />
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
