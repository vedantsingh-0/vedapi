import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  UserRound,
  Stethoscope,
  Gift,
} from "lucide-react";
import { ApiError } from "@/api/client";
import "@/visits/vedapi.css";
import "./signin.css";
import { dashboardFor, signInRole, type PortalRole } from "./roles";

type Props = {
  login: (email: string, password: string) => Promise<void>;
  registerPatient: (
    name: string,
    email: string,
    password: string,
    referralCode?: string,
  ) => Promise<void>;
  demo?: boolean;
  from?: string;
  sessionError?: string | null;
};
export function SignIn({
  login,
  registerPatient,
  demo = false,
  from,
  sessionError,
}: Props) {
  const [params, setParams] = useSearchParams();
  const registering = !demo && params.get("mode") === "register";
  const role = registering ? "PATIENT" : signInRole(params.get("role"), from);
  const patient = role === "PATIENT";
  useEffect(() => {
    document.title =
      "Vedapi | " + (registering ? "Create a patient account" : "Sign in");
  }, [registering]);
  const [referral, setReferral] = useState(
    params.get("ref")?.slice(0, 12).toUpperCase() ?? "",
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sessionError ?? "");
  const home = demo ? "/login" : "/";
  function choose(next: PortalRole) {
    if (next === role && !registering) return;
    setParams({ role: next.toLowerCase() }, { replace: true });
    setEmail("");
    setPassword("");
    setConfirm("");
    setReveal(false);
    setError("");
  }
  function toggle() {
    setParams(registering ? { role: "patient" } : { mode: "register" }, {
      replace: true,
    });
    setError("");
    setPassword("");
    setConfirm("");
    setReveal(false);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || demo) return;
    setError("");
    if (registering && name.trim().length < 2) {
      setError("Enter your full name.");
      return;
    }
    if (registering && password !== confirm) {
      setError("The passwords don’t match. Check both fields.");
      return;
    }
    if (registering && new TextEncoder().encode(password).length > 72) {
      setError("Choose a shorter password. Use no more than 72 bytes.");
      return;
    }
    setBusy(true);
    try {
      if (registering)
        await registerPatient(
          name.trim(),
          email.trim(),
          password,
          referral.trim() || undefined,
        );
      else await login(email.trim(), password);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to connect to Vedapi. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="vedapi vd-auth">
      <section className="vd-photo">
        <Link to={home} className="brand" aria-label="Vedapi home">
          <span aria-hidden="true" className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          Vedapi
        </Link>
        <div className="vd-line">
          <h2>
            Care that comes
            <br />
            to <em>you.</em>
          </h2>
          <p>Book home visits and keep your session notes in one place.</p>
        </div>
      </section>
      <section className="vd-right">
        {demo ? (
          <span />
        ) : (
          <Link className="vd-back" to={home}>
            <ArrowLeft />
            Back to home
          </Link>
        )}
        <div className="vd-box">
          <h1>{registering ? "Create your account" : "Welcome back"}</h1>
          <p>
            {registering
              ? "Register as a patient to book your first visit."
              : "Choose your role to continue."}
          </p>
          {!registering && (
            <div className="vd-roles" role="group" aria-label="Account role">
              <button
                type="button"
                disabled={busy}
                onClick={() => choose("PATIENT")}
                aria-pressed={patient}
              >
                <UserRound />
                Patient
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => choose("PHYSIOTHERAPIST")}
                aria-pressed={!patient}
              >
                <Stethoscope />
                Physiotherapist
              </button>
            </div>
          )}
          {demo && (
            <p className="vd-demo">
              Demo only. Switch roles to see the same bookings. Refreshing
              resets the sample data.
            </p>
          )}
          {error && (
            <p className="vd-error" role="alert">
              {error}
            </p>
          )}
          <form onSubmit={submit}>
            <fieldset disabled={busy || demo}>
              {registering && (
                <label htmlFor="name">
                  Full name
                  <span className="vd-input">
                    <UserRound />
                    <input
                      id="name"
                      name="name"
                      autoComplete="name"
                      minLength={2}
                      maxLength={100}
                      required
                      placeholder="Your full name"
                      value={demo ? "Meera Sharma" : name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </span>
                </label>
              )}
              <label htmlFor="email">
                Email address
                <span className="vd-input">
                  <Mail />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    required
                    placeholder="you@example.com"
                    value={
                      demo
                        ? patient
                          ? "meera@example.test"
                          : "ananya@example.test"
                        : email
                    }
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </span>
              </label>
              <label htmlFor="password">
                Password
                <span className="vd-input">
                  <LockKeyhole />
                  <input
                    id="password"
                    name="password"
                    required
                    type={reveal ? "text" : "password"}
                    autoComplete={
                      registering ? "new-password" : "current-password"
                    }
                    minLength={registering ? 8 : 1}
                    maxLength={100}
                    value={demo ? "preview-only" : password}
                    placeholder={
                      registering
                        ? "At least 8 characters"
                        : "Enter your password"
                    }
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="vd-eye"
                    aria-label={reveal ? "Hide password" : "Show password"}
                    onClick={() => setReveal(!reveal)}
                  >
                    {reveal ? <EyeOff /> : <Eye />}
                  </button>
                </span>
              </label>
              {registering && (
                <label htmlFor="confirm">
                  Confirm password
                  <span className="vd-input">
                    <LockKeyhole />
                    <input
                      id="confirm"
                      type={reveal ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      maxLength={100}
                      value={confirm}
                      placeholder="Repeat your password"
                      onChange={(e) => setConfirm(e.target.value)}
                    />
                  </span>
                </label>
              )}
              {registering && (
                <label htmlFor="referral">
                  Referral code (optional)
                  <span className="vd-input">
                    <Gift />
                    <input
                      id="referral"
                      name="referralCode"
                      value={referral}
                      onChange={(e) =>
                        setReferral(e.target.value.toUpperCase())
                      }
                      placeholder="Enter your friend’s code"
                      autoComplete="off"
                      maxLength={12}
                      pattern="[0-9A-F]{12}"
                      title="Enter the 12-character code from your friend."
                    />
                  </span>
                </label>
              )}
            </fieldset>
            {demo ? (
              <Link className="primary" to={dashboardFor(role)}>
                {patient ? "Open patient demo" : "Open physiotherapist demo"}
                <ArrowRight />
              </Link>
            ) : (
              <button type="submit" className="primary" disabled={busy}>
                {busy
                  ? "Please wait…"
                  : registering
                    ? "Create patient account"
                    : "Sign in"}
                <ArrowRight />
              </button>
            )}
          </form>
          {!demo && patient && (
            <p className="vd-switch">
              {registering ? "Already have an account?" : "New to Vedapi?"}{" "}
              <button type="button" onClick={toggle} disabled={busy}>
                {registering ? "Sign in" : "Create a patient account"}
              </button>
            </p>
          )}
          {!demo && !patient && (
            <p className="vd-switch">
              Use the account provided by your clinic.
            </p>
          )}
          {demo && (
            <p className="vd-switch">
              {patient
                ? "Meera Sharma · Patient"
                : "Dr. Ananya Rao · Physiotherapist"}
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
