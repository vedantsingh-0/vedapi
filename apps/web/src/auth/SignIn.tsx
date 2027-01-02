import { useEffect, useState, useRef, type FormEvent } from "react";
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
import type { AuthState } from "./useAuth";
import { documents } from "./documentFiles";
import { DocumentFields } from "./Documents";
import { api, ApiError } from "@/api/client";
import "@/visits/vedapi.css";
import "./signin.css";
import { dashboardFor, signInRole, type PortalRole } from "./roles";

type SignupOptions = { emailVerification: boolean };
type Props = Pick<AuthState, "loginWithOtp" | "registerPatient"> & {
  demo?: boolean;
  from?: string;
  sessionError?: string | null;
};
export function SignIn({
  loginWithOtp,
  registerPatient,
  demo = false,
  from,
  sessionError,
}: Props) {
  const [params, setParams] = useSearchParams();
  const registering = !demo && params.get("mode") === "register";
  const recovering = !demo && params.get("mode") === "recover";
  const verifying = registering || recovering;
  const [resetDone, setResetDone] = useState(false);
  const role = signInRole(params.get("role"), registering ? undefined : from);
  const patient = role === "PATIENT";
  const uploading = !demo && !patient && params.get("mode") === "documents";
  const applying = registering && !patient;
  useEffect(() => {
    document.title =
      "Vedapi | " +
      (recovering
        ? "Reset password"
        : applying
          ? "Physiotherapist application"
          : registering
            ? "Create a patient account"
            : "Sign in");
  }, [registering, applying, recovering]);
  const [referral, setReferral] = useState(
    params.get("ref")?.slice(0, 12).toUpperCase() ?? "",
  );
  const [academic, setAcademic] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [options, setOptions] = useState<SignupOptions | null>(null);
  const [preferPassword, setPreferPassword] = useState(false);
  const signingIn = !demo && !verifying && !uploading;
  const available = options?.emailVerification;
  const target = contact.trim().toLowerCase();
  const codePath = signingIn
    ? "login/email-code"
    : recovering
      ? "recovery/email-code"
      : uploading
        ? "pending-documents/email-code"
        : "email-code";
  useEffect(() => {
    if (demo) return;
    let current = true;
    setOptions(null);
    api
      .get<SignupOptions>("/api/auth/signup-options", false)
      .then((result) => {
        if (current) setOptions(result);
      })
      .catch(() => {
        if (current)
          setError("Could not check email verification. Refresh to try again.");
      });
    return () => {
      current = false;
    };
  }, [demo]);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sessionError ?? "");
  const [submitted, setSubmitted] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const generation = useRef({ value: 0 });
  const [code, setCode] = useState("");
  const [resendAt, setResendAt] = useState(0);
  useEffect(() => {
    setSentTo("");
    setCode("");
    setResendAt(0);
    const attempt = generation.current;
    return () => {
      attempt.value++;
    };
  }, [contact, role, codePath, preferPassword]);
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (sentTo && !busy) codeInput.current?.focus();
  }, [sentTo, busy]);
  useEffect(() => {
    if (!resendAt) return;
    const timer = setTimeout(
      () => setResendAt(0),
      Math.max(0, resendAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [resendAt]);
  async function send() {
    const current = generation.current.value;
    await api.post("/api/auth/" + codePath, { email: target }, false);
    if (generation.current.value !== current) return;
    setSentTo(target);
    setCode("");
    setResendAt(Date.now() + 60000);
  }
  async function resend() {
    setBusy(true);
    setError("");
    try {
      await send();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Unable to send the email code. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const action = busy
    ? "Please wait…"
    : !sentTo
      ? "Send email code"
      : signingIn
        ? "Verify OTP and sign in"
        : recovering
          ? "Verify email and reset password"
          : uploading
            ? "Verify email and submit documents"
            : applying
              ? "Verify email and submit application"
              : "Verify email and create account";
  const home = demo ? "/login" : "/";
  function choose(next: PortalRole) {
    if (next === role && !verifying && !uploading) return;
    setParams({ role: next.toLowerCase() }, { replace: true });
    setContact("");
    setPreferPassword(false);
    setPassword("");
    setConfirm("");
    setReveal(false);
    setResetDone(false);
    setAcademic(false);
    setSubmitted(false);
    setError("");
  }
  function toggle() {
    setParams(
      verifying || uploading
        ? { role: role.toLowerCase() }
        : { mode: "register", role: role.toLowerCase() },
      {
        replace: true,
      },
    );
    setResetDone(false);
    setPreferPassword(false);
    setAcademic(false);
    setSubmitted(false);
    setError("");
    setPassword("");
    setConfirm("");
    setReveal(false);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || demo) return;
    setError("");
    if (registering && name.trim().length < 2) {
      setError("Enter your full name.");
      return;
    }
    if (verifying && password !== confirm) {
      setError("The passwords don’t match. Check both fields.");
      return;
    }
    if (verifying && new TextEncoder().encode(password).length > 72) {
      setError("Choose a shorter password. Use no more than 72 bytes.");
      return;
    }
    setBusy(true);
    try {
      if (!sentTo) {
        if (available) await send();
        return;
      }
      if (signingIn) {
        await loginWithOtp(
          target,
          code,
          role,
          preferPassword ? password : undefined,
        );
      } else if (recovering) {
        await api.post(
          "/api/auth/recovery/reset",
          { email: target, emailCode: code, password },
          false,
        );

        setCode("");
        setSentTo("");
        setPassword("");
        setConfirm("");
        setReveal(false);
        setResetDone(true);
      } else if (uploading) {
        const form = new FormData(e.currentTarget);
        const files = await documents(form);
        await api.post(
          "/api/auth/pending-documents",
          {
            email: target,
            emailCode: code,
            password,
            licenseNumber: String(form.get("licenseNumber")).trim(),
            documents: files,
          },
          false,
        );
        setPassword("");
        setReveal(false);
        setSubmitted(true);
      } else if (applying) {
        const data = new FormData(e.currentTarget);
        const field = (key: string) => String(data.get(key) ?? "").trim();
        const professional = {
          qualification: field("qualification"),
          institution: field("institution"),
          ...(academic
            ? {
                rollNumber: field("rollNumber"),
                graduationYear: Number(field("graduationYear")),
              }
            : { licenseNumber: field("licenseNumber") }),
        };
        if (
          professional.qualification.length < 2 ||
          professional.institution.length < 2 ||
          (academic
            ? field("rollNumber").length < 2
            : field("licenseNumber").length < 3)
        ) {
          setError(
            academic
              ? "Enter your qualification, institution and roll number."
              : "Enter a qualification, institution and registration number.",
          );
          return;
        }
        const attachments = await documents(data, academic);

        const result = await api.post<{ user: { accountStatus: string } }>(
          "/api/auth/register",
          {
            role: "PHYSIOTHERAPIST",
            email: target,
            emailCode: code,
            name: name.trim(),
            password,
            professional: {
              ...professional,
              documents: attachments,
            },
          },
          false,
        );
        if (result.user.accountStatus !== "PENDING_VERIFICATION") {
          setError(
            "We couldn’t confirm your application. Contact Vedapi before trying again.",
          );
          return;
        }

        setCode("");
        setPassword("");
        setConfirm("");
        setReveal(false);
        setSubmitted(true);
      } else if (registering)
        await registerPatient(
          name.trim(),
          target,
          password,
          referral.trim() || undefined,
          code,
        );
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
          <h1>
            {recovering
              ? "Reset password"
              : uploading
                ? "Add a missing certificate"
                : applying
                  ? "Join as a physiotherapist"
                  : registering
                    ? "Create your account"
                    : "Welcome back"}
          </h1>
          <p>
            {recovering
              ? "Use the verified email address on your account. Resetting signs you out on all devices."
              : uploading
                ? "Use your application email and password. We’ll send a code before you submit documents."
                : applying
                  ? "Submit your details for review. Sign-in requires professional approval."
                  : registering
                    ? "Register as a patient to book your first visit."
                    : "Choose your role and verify your email to sign in."}
          </p>
          {!verifying && !uploading && (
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
          {signingIn && (
            <div className="vd-method" role="group" aria-label="Sign-in method">
              <button
                type="button"
                aria-pressed={!preferPassword}
                disabled={busy}
                onClick={() => {
                  setPreferPassword(false);
                  setPassword("");
                  setReveal(false);
                  setError("");
                }}
              >
                Email OTP
              </button>
              <button
                type="button"
                aria-pressed={preferPassword}
                disabled={busy}
                onClick={() => {
                  setPreferPassword(true);
                  setError("");
                }}
              >
                Password + OTP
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
          {recovering && resetDone ? (
            <p className="vd-demo" role="status">
              Password updated. Sign in with an email code or your new password
              and a code.
            </p>
          ) : (applying || uploading) && submitted ? (
            <p className="vd-demo" role="status">
              <strong>
                {uploading
                  ? "Certificates submitted."
                  : "Application submitted."}
              </strong>{" "}
              {applying && academic
                ? "Your academic record is awaiting review. Add your professional registration number and certificate for sign-in and bookings."
                : "Your application is waiting for the admin to review it."}
            </p>
          ) : (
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
                {applying && (
                  <>
                    <label>
                      Qualification
                      <span className="vd-input">
                        <input
                          name="qualification"
                          required
                          minLength={2}
                          maxLength={200}
                          placeholder="e.g. BPT"
                        />
                      </span>
                    </label>
                    <label>
                      Institution
                      <span className="vd-input">
                        <input
                          name="institution"
                          required
                          minLength={2}
                          maxLength={200}
                          placeholder="College or university"
                        />
                      </span>
                    </label>
                  </>
                )}
                {(applying || uploading) && (
                  <DocumentFields
                    academic={applying && academic}
                    uploading={uploading}
                    change={setAcademic}
                  />
                )}
                <div className="vd-contact">
                  <div className="vd-contact-row">
                    <label htmlFor="email">Email address</label>
                    {!demo && (
                      <button type="button" disabled>
                        Mobile OTP · Coming soon
                      </button>
                    )}
                  </div>
                  <span className="vd-input">
                    <Mail />
                    <input
                      id="email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      maxLength={254}
                      required
                      placeholder="you@example.com"
                      value={
                        demo
                          ? patient
                            ? "meera@example.test"
                            : "ananya@example.test"
                          : contact
                      }
                      onChange={(e) => setContact(e.target.value)}
                    />
                  </span>
                  {signingIn && preferPassword && (
                    <p className="vd-field-help">
                      For older accounts, use your existing password and the
                      code sent to your email.
                    </p>
                  )}
                  {options && !available && (
                    <p role="status" className="vd-field-help">
                      Email verification is unavailable. Contact Vedapi for
                      help.
                    </p>
                  )}
                </div>
                {sentTo && (
                  <div className="vd-code">
                    <label htmlFor="emailCode">
                      Email verification code
                      <span className="vd-input">
                        <input
                          id="emailCode"
                          ref={codeInput}
                          required
                          autoComplete="one-time-code"
                          inputMode="numeric"
                          maxLength={6}
                          pattern="[0-9]{6}"
                          placeholder="6 digits"
                          value={code}
                          onChange={(e) =>
                            setCode(e.target.value.replace(/[^0-9]/g, ""))
                          }
                        />
                      </span>
                    </label>
                    <p role="status">
                      Check your email at {sentTo} for the code. It expires in
                      10 minutes.
                    </p>
                    <button
                      type="button"
                      disabled={busy || !!resendAt}
                      onClick={() => void resend()}
                    >
                      {resendAt
                        ? "Resend available after 1 minute"
                        : "Resend code"}
                    </button>
                  </div>
                )}
                {(!signingIn || preferPassword) && (!recovering || sentTo) && (
                  <label htmlFor="password">
                    {recovering ? "New password" : "Password"}
                    <span className="vd-input">
                      <LockKeyhole />
                      <input
                        id="password"
                        name="password"
                        required
                        type={reveal ? "text" : "password"}
                        autoComplete={
                          verifying ? "new-password" : "current-password"
                        }
                        minLength={verifying ? 8 : 1}
                        maxLength={100}
                        value={demo ? "preview-only" : password}
                        placeholder={
                          verifying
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
                )}
                {verifying && (!recovering || sentTo) && (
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
                {registering && patient && (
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
                <button
                  type="submit"
                  className="primary"
                  disabled={busy || !available}
                >
                  {action}
                  <ArrowRight />
                </button>
              )}
            </form>
          )}
          {signingIn && (
            <p className="vd-switch">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPassword("");
                  setReveal(false);
                  setError("");
                  setParams({ role: role.toLowerCase(), mode: "recover" });
                }}
              >
                Forgot password?
              </button>
            </p>
          )}
          {!demo && (
            <p className="vd-switch">
              {recovering
                ? ""
                : registering || uploading
                  ? "Already have an account?"
                  : "New to Vedapi?"}{" "}
              <button type="button" onClick={toggle} disabled={busy}>
                {verifying || uploading
                  ? "Sign in"
                  : patient
                    ? "Create a patient account"
                    : "Create a physiotherapist account"}
              </button>
            </p>
          )}
          {!demo &&
            !patient &&
            !uploading &&
            !recovering &&
            (!submitted || academic) && (
              <p className="vd-switch">
                <Link to="/login?role=physiotherapist&mode=documents">
                  Already applied? Add a missing certificate
                </Link>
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
