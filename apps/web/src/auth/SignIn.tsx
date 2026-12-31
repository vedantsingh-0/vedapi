import { useEffect, useState, useRef, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  Smartphone,
  UserRound,
  Stethoscope,
  Gift,
} from "lucide-react";
import type { PhoneConfig, startPhone } from "./firebasePhone";
import { identity } from "./identity";
import { documents } from "./documentFiles";
import { DocumentFields } from "./Documents";
import { api, ApiError } from "@/api/client";
import "@/visits/vedapi.css";
import "./signin.css";
import { dashboardFor, signInRole, type PortalRole } from "./roles";

type SignupOptions = {
  phoneVerification: boolean;
  emailVerification: boolean;
  firebase: PhoneConfig | null;
};
type PhoneChallenge = Awaited<ReturnType<typeof startPhone>>;
type Props = {
  loginWithOtp: (
    contact: string,
    proof: string,
    expectedRole: PortalRole,
  ) => Promise<void>;
  login: (
    contact: string,
    password: string,
    expectedRole?: PortalRole,
  ) => Promise<void>;
  registerPatient: (
    name: string,
    contact: string,
    password: string,
    referralCode?: string,
    code?: string,
  ) => Promise<void>;
  demo?: boolean;
  from?: string;
  sessionError?: string | null;
};
export function SignIn({
  login,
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
  const [byEmail, setByEmail] = useState(demo);
  const [options, setOptions] = useState<SignupOptions | null>(null);
  const [preferPassword, setPreferPassword] = useState(false);
  const signingIn = !demo && !verifying && !uploading;
  const available = byEmail
    ? options?.emailVerification
    : options?.phoneVerification && !!options.firebase;
  const canUseOtp = signingIn && !!available;
  const otpLogin = canUseOtp && !preferPassword;
  const needsCode = verifying || otpLogin;
  const realSms = options?.firebase?.mode === "pilot";
  const sendLabel = byEmail
    ? "Send email code"
    : realSms
      ? "Send SMS code"
      : "Get test code";
  const channel = byEmail ? "email" : "phone";
  const target = byEmail ? contact.trim().toLowerCase() : contact.trim();
  useEffect(() => {
    if (demo || uploading) return;
    let current = true;
    setOptions(null);
    api
      .get<SignupOptions>("/api/auth/signup-options", false)
      .then((result) => {
        if (current) setOptions(result);
      })
      .catch(() => {
        if (current)
          setError(
            verifying
              ? "Could not check verification options. Refresh this page to try again."
              : "Could not check OTP availability. Use your password or refresh to try again.",
          );
      });
    return () => {
      current = false;
    };
  }, [verifying, demo, uploading]);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sessionError ?? "");
  const [submitted, setSubmitted] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const challenge = useRef<PhoneChallenge | null>(null);
  const captcha = useRef<HTMLDivElement>(null);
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
      challenge.current?.dispose();
      challenge.current = null;
    };
  }, [contact, byEmail, registering, recovering, role, uploading, otpLogin]);
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (otpLogin && sentTo && !busy) codeInput.current?.focus();
  }, [otpLogin, sentTo, busy]);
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
    if (byEmail)
      await api.post(
        otpLogin
          ? "/api/auth/login/email-code"
          : recovering
            ? "/api/auth/recovery/email-code"
            : "/api/auth/email-code",
        { email: target },
        false,
      );
    else {
      if (!options?.firebase || !captcha.current)
        throw new Error("Mobile verification unavailable");
      const { startPhone } = await import("./firebasePhone");
      const next = await startPhone(options.firebase, target, captcha.current);
      if (current !== generation.current.value) {
        next.dispose();
        return;
      }
      challenge.current?.dispose();
      challenge.current = next;
    }
    if (generation.current.value !== current) return;
    setSentTo(target);
    setCode("");
    setResendAt(Date.now() + 60000);
  }
  function verificationError(e: unknown) {
    if (e instanceof ApiError) {
      if (e.code === "INVALID_PHONE_PROOF") {
        setCode("");
        setSentTo("");
        challenge.current?.dispose();
        challenge.current = null;
      }
      return e.message;
    }
    if (e && typeof e === "object" && "code" in e) {
      switch (e.code) {
        case "auth/invalid-verification-code":
          return "That code is incorrect. Check it and try again.";
        case "auth/code-expired":
        case "auth/session-expired":
          challenge.current?.dispose();
          challenge.current = null;
          setSentTo("");
          setCode("");
          return "This code expired. Request a new one.";
        case "auth/too-many-requests":
        case "auth/quota-exceeded":
          return "Too many requests. Please try again later.";
        case "auth/unauthorized-domain":
        case "auth/operation-not-allowed":
          return "Phone verification isn’t enabled for this site. Contact Vedapi.";
      }
    }
    return "Could not verify this number. Check your connection or request another code.";
  }
  async function resend() {
    setBusy(true);
    setError("");
    try {
      await send();
    } catch (e) {
      setError(verificationError(e));
    } finally {
      setBusy(false);
    }
  }
  const action = busy
    ? "Please wait…"
    : otpLogin
      ? sentTo
        ? "Verify OTP and sign in"
        : sendLabel
      : verifying
        ? sentTo
          ? (byEmail ? "Verify email and " : "Verify mobile and ") +
            (recovering
              ? "reset password"
              : applying
                ? "submit application"
                : "create account")
          : sendLabel
        : uploading
          ? "Submit for verification"
          : "Sign in";
  const home = demo ? "/login" : "/";
  function choose(next: PortalRole) {
    if (next === role && !verifying && !uploading) return;
    setParams({ role: next.toLowerCase() }, { replace: true });
    setContact("");
    setByEmail(false);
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
      if (needsCode && !sentTo) {
        if (available) await send();
        return;
      }
      if (otpLogin) {
        const proof = byEmail ? code : await challenge.current!.confirm(code);
        await loginWithOtp(target, proof, role);
      } else if (recovering) {
        const proof = byEmail ? code : await challenge.current!.confirm(code);
        await api.post(
          "/api/auth/recovery/reset",
          { ...identity(target, proof), password },
          false,
        );
        challenge.current?.dispose();
        challenge.current = null;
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
            ...identity(target),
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
        const proof = byEmail ? code : await challenge.current!.confirm(code);
        const result = await api.post<{ user: { accountStatus: string } }>(
          "/api/auth/register",
          {
            role: "PHYSIOTHERAPIST",
            ...identity(target, proof),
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
        challenge.current?.dispose();
        challenge.current = null;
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
          byEmail ? code : await challenge.current!.confirm(code),
        );
      else await login(target, password, role);
    } catch (err) {
      setError(
        needsCode && !byEmail
          ? verificationError(err)
          : err instanceof ApiError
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
              ? "Use the verified mobile number or email on your account. Resetting signs you out on all devices."
              : uploading
                ? "Use the mobile number or email and password from your pending application. This does not sign you in."
                : applying
                  ? "Submit your details for review. Sign-in requires professional approval."
                  : registering
                    ? "Register as a patient to book your first visit."
                    : "Choose your role to continue."}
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
          {canUseOtp && (
            <div className="vd-method" role="group" aria-label="Sign-in method">
              <button
                type="button"
                aria-pressed={otpLogin}
                disabled={busy}
                onClick={() => {
                  setPreferPassword(false);
                  setPassword("");
                  setReveal(false);
                  setError("");
                }}
              >
                Sign in with OTP
              </button>
              <button
                type="button"
                aria-pressed={!otpLogin}
                disabled={busy}
                onClick={() => {
                  setPreferPassword(true);
                  setError("");
                }}
              >
                Use password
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
              Password updated. Sign in with your new password.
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
                    <label htmlFor={channel}>
                      {byEmail ? "Email address" : "Mobile number"}
                    </label>
                    {!demo && (
                      <button
                        type="button"
                        onClick={() => {
                          setByEmail(!byEmail);
                          setPreferPassword(false);
                          setContact("");
                          setPassword("");
                          setConfirm("");
                          setReveal(false);
                          setError("");
                        }}
                      >
                        {byEmail ? "Use mobile" : "Use email instead"}
                      </button>
                    )}
                  </div>
                  <span className="vd-input">
                    {byEmail ? <Mail /> : <Smartphone />}
                    <input
                      key={channel}
                      id={channel}
                      name={channel}
                      type={byEmail ? "email" : "tel"}
                      inputMode={byEmail ? "email" : "tel"}
                      autoComplete={
                        registering || otpLogin
                          ? byEmail
                            ? "email"
                            : "tel"
                          : "username"
                      }
                      pattern={
                        byEmail
                          ? undefined
                          : String.raw`(?:\+?91[ \-]?|0)?[6-9](?:[ \-]?[0-9]){9}`
                      }
                      title={
                        byEmail
                          ? undefined
                          : "Enter a 10-digit Indian mobile number, with or without +91."
                      }
                      maxLength={byEmail ? 254 : 24}
                      required
                      placeholder={
                        byEmail ? "you@example.com" : "10-digit mobile number"
                      }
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
                  {needsCode && !byEmail && options?.firebase && (
                    <>
                      <p className="vd-field-help">
                        {realSms ? (
                          "By requesting a code, you agree that Google may process and store your mobile number for verification and fraud prevention. SMS rates may apply."
                        ) : (
                          <>
                            {options.firebase.mode === "emulator"
                              ? "Local test only. Enter a sample Indian number. Get the code from the Firebase terminal."
                              : otpLogin
                                ? "Use a verified Firebase test number on your account and its preset code."
                                : "Testing only. Use a Firebase test number and the code provided by your administrator."}{" "}
                            No SMS will be sent.
                          </>
                        )}
                      </p>
                      <div ref={captcha} />
                    </>
                  )}
                  {verifying && options && !available && (
                    <p role="status" className="vd-field-help">
                      {options.phoneVerification || options.emailVerification
                        ? (byEmail ? "Email" : "SMS") +
                          " verification is unavailable. Choose the other option."
                        : recovering
                          ? "Recovery is unavailable here. Contact Vedapi for help."
                          : "New signups are paused until verification is connected. Existing users can sign in."}
                    </p>
                  )}
                </div>
                {needsCode && sentTo && (
                  <div className="vd-code">
                    <label htmlFor={channel + "Code"}>
                      {otpLogin
                        ? "One-time code (OTP)"
                        : (byEmail ? "Email" : realSms ? "SMS" : "Test") +
                          " verification code"}
                      <span className="vd-input">
                        <input
                          id={channel + "Code"}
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
                      {byEmail
                        ? "Check your email at " +
                          sentTo +
                          " for the code. It expires in 10 minutes."
                        : realSms
                          ? "Enter the code sent by SMS to " + sentTo + "."
                          : "Enter the test code for " + sentTo + "."}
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
                {!otpLogin && (!recovering || sentTo) && (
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
                        onChange={(e) => {
                          if (signingIn) setPreferPassword(true);
                          setPassword(e.target.value);
                        }}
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
                  disabled={busy || (needsCode && !available)}
                >
                  {action}
                  <ArrowRight />
                </button>
              )}
            </form>
          )}
          {signingIn && !otpLogin && (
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
