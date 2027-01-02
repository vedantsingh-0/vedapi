import { ProviderChoices, ProviderProfile } from "@/visits/ProviderChoices";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CalendarDays,
  Check,
  Copy,
  Gift,
  PhoneCall,
  RefreshCw,
  Search,
  UserRound,
} from "lucide-react";
import {
  errorMessage,
  formatVisit,
  indiaDate,
  startInstant,
  type Provider,
  type ProviderResults,
  type Service,
} from "@/visits/api";
import {
  callTime,
  halfHours,
  clinicPrice,
  priceNote,
  visitPrice,
  type CallData,
  type CallGateway,
  type CallStatus,
  type Catalog,
  type IntroCall,
} from "./api";
import "./calls.css";

export function CallForm({
  gateway,
  catalog,
  demo,
  onBooked,
}: {
  gateway: CallGateway;
  catalog: Catalog;
  demo: boolean;
  onBooked: (call: IntroCall) => void;
}) {
  const [services, setServices] = useState<Service[]>([]);
  const [serviceId, setService] = useState("");
  const [results, setResults] = useState<ProviderResults | null>(null);
  const [provider, setProvider] = useState<Provider | null>(null);
  const resultSection = useRef<HTMLElement>(null);
  const review = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (provider) review.current?.focus();
    else if (results) resultSection.current?.focus();
  }, [provider, results]);
  const [phone, setPhone] = useState(demo ? "9000000000" : "");
  const [day, setDay] = useState(indiaDate(Date.now() + 86400000));
  const [time, setTime] = useState("10:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setError("");
    catalog()
      .then(({ services }) => {
        if (alive) {
          setServices(services);
          setService(services[0]?.id || "");
          if (!services.length)
            setError("No treatments are available for callbacks right now.");
        }
      })
      .catch((e) => {
        if (alive) setError(errorMessage(e));
      });
    return () => {
      alive = false;
    };
  }, [catalog, retry]);
  function resetChoice() {
    setProvider(null);
    setResults(null);
    setError("");
  }
  async function search() {
    if (busy || !day || !time || !serviceId) return;
    resetChoice();
    const preferredAt = startInstant(day, time);
    if (Date.parse(preferredAt) <= Date.now()) {
      setError("Choose a future time in India.");
      return;
    }
    setBusy(true);
    try {
      setResults(await gateway.providers(serviceId, preferredAt));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!provider) return search();
    if (busy || !day || !time) return;
    const preferredAt = startInstant(day, time);
    if (Date.parse(preferredAt) <= Date.now()) {
      setError("Choose a future time in India.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await gateway.request({
        serviceId,
        physiotherapistId: provider.id,
        phone,
        preferredAt,
      });
      onBooked(data.call);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="ws-panel ic-form" onSubmit={submit}>
      <h2 tabIndex={-1} ref={review}>
        {provider ? "Review your call request" : "Choose a callback time"}
      </h2>
      {provider ? (
        <>
          <ProviderProfile provider={provider} />
          <p>{services.find((s) => s.id === serviceId)?.name} · 30 minutes</p>
          <p>{formatVisit(startInstant(day, time))} IST</p>
        </>
      ) : (
        <fieldset disabled={busy}>
          <label>
            Treatment
            <select
              value={serviceId}
              onChange={(e) => {
                setService(e.target.value);
                resetChoice();
              }}
              required
            >
              {!services.length && <option value="">Select a treatment</option>}
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="ic-pair">
            <label>
              Preferred date
              <input
                type="date"
                required
                min={indiaDate()}
                max={indiaDate(Date.now() + 30 * 86400000)}
                value={day}
                onChange={(e) => {
                  resetChoice();
                  setDay(e.target.value);
                }}
              />
            </label>
            <label>
              Preferred time (IST)
              <select
                value={time}
                onChange={(e) => {
                  resetChoice();
                  setTime(e.target.value);
                }}
                required
              >
                {halfHours.map((t) => (
                  <option key={t} value={t}>
                    {callTime(t)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </fieldset>
      )}
      {provider && (
        <fieldset disabled={busy}>
          <label>
            Mobile number
            <div className="ic-phone">
              <span>+91</span>
              <input
                type="tel"
                inputMode="numeric"
                required
                pattern="[6-9][0-9]{9}"
                title="Use a 10-digit Indian mobile number."
                placeholder="10-digit mobile number"
                value={phone}
                maxLength={10}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                readOnly={demo}
                autoComplete={demo ? "off" : "tel-national"}
              />
            </div>
          </label>
        </fieldset>
      )}
      {provider && demo && (
        <p className="ws-muted">Sample number only. No call will be placed.</p>
      )}
      {error && (
        <div role="alert" className="ws-alert">
          {error}{" "}
          {!serviceId && (
            <button
              type="button"
              className="ws-link"
              onClick={() => setRetry((n) => n + 1)}
            >
              Retry
            </button>
          )}
        </div>
      )}
      <button type="submit" className="ws-button" disabled={busy || !serviceId}>
        {provider ? <PhoneCall /> : <Search />}
        {provider
          ? busy
            ? "Sending…"
            : "Request free call"
          : busy
            ? "Checking availability…"
            : "Find physiotherapists"}
      </button>
      {provider && (
        <>
          <button
            type="button"
            className="ws-link"
            onClick={resetChoice}
            disabled={busy}
          >
            Change selection
          </button>
          <p className="ws-muted">
            The receptionist or your physiotherapist will confirm the time. No
            payment is required.
          </p>
        </>
      )}
      {!provider && results && (
        <section tabIndex={-1} ref={resultSection} aria-live="polite">
          <ProviderChoices
            results={results}
            time={time}
            onSelect={(person, slot) => {
              setProvider(person);
              setTime(slot);
              setError("");
            }}
          />
        </section>
      )}
    </form>
  );
}

function Referral({ code, demo }: { code: string; demo: boolean }) {
  const [status, setStatus] = useState("");
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(text === code ? "Code copied." : "Invite link copied.");
    } catch {
      setStatus(
        "Select and copy the code above, then share it with your friend.",
      );
    }
  }
  const invite = () =>
    new URL(
      "/login?mode=register&ref=" + encodeURIComponent(code),
      window.location.origin,
    ).href;
  return (
    <section className="ws-panel ic-ref">
      <div className="ic-icon">
        <Gift />
      </div>
      <h2>Refer a friend</h2>
      <p>
        {demo
          ? "This is a sample code. In the live app, friends can enter your code when they create a patient account."
          : "Share your code with a friend. They can enter it when creating a patient account or use your invite link."}
      </p>
      <code>{code}</code>
      <div className="ic-actions">
        <button className="ws-secondary" onClick={() => void copy(code)}>
          <Copy />
          Copy code
        </button>
        {!demo && (
          <button className="ws-button" onClick={() => void copy(invite())}>
            Copy invite link
          </button>
        )}
      </div>
      {status && <p role="status">{status}</p>}
    </section>
  );
}
function CallCard({
  call,
  therapist,
  busy,
  change,
  demo,
}: {
  call: IntroCall;
  therapist: boolean;
  busy: boolean;
  change: (status: Exclude<CallStatus, "REQUESTED">) => void;
  demo: boolean;
}) {
  const { status, preferredAt } = call;
  const open = status === "REQUESTED" || status === "CONFIRMED";
  const future = Date.parse(preferredAt) > Date.now();
  const [cancel, setCancel] = useState(false);
  return (
    <article className="ws-panel ic-card">
      <div className="ic-row">
        <h2>{call.service.name}</h2>
        <span className={"ic-status ic-" + status}>
          {status === "REQUESTED"
            ? "Awaiting confirmation"
            : status === "CANCELLED"
              ? "Cancelled"
              : status === "COMPLETED"
                ? "Completed"
                : "Confirmed"}
        </span>
      </div>
      <p>
        <UserRound />
        {therapist
          ? call.patient.firstName + " " + call.patient.lastName
          : call.physiotherapist.displayName}
      </p>
      <p>
        <CalendarDays />
        {formatVisit(preferredAt)} IST
      </p>
      <p>
        <PhoneCall />
        {!demo && therapist && status === "CONFIRMED" ? (
          <a href={"tel:+91" + call.phone}>+91 {call.phone}</a>
        ) : (
          "+91 " + call.phone
        )}
      </p>
      {open && !future && status === "REQUESTED" && (
        <p>Requested time has passed. Cancel to request another time.</p>
      )}
      {open && (
        <div className="ic-actions">
          {cancel ? (
            <>
              <button
                className="ws-secondary"
                disabled={busy}
                onClick={() => setCancel(false)}
              >
                Keep call
              </button>
              <button
                className="ws-button"
                disabled={busy}
                onClick={() => change("CANCELLED")}
              >
                Confirm cancellation
              </button>
            </>
          ) : (
            <>
              {therapist && status === "REQUESTED" && future && (
                <button
                  className="ws-button"
                  disabled={busy}
                  onClick={() => change("CONFIRMED")}
                >
                  <Check />
                  Confirm call
                </button>
              )}
              {therapist && status === "CONFIRMED" && !future && (
                <button
                  className="ws-button"
                  disabled={busy}
                  onClick={() => change("COMPLETED")}
                >
                  Mark complete
                </button>
              )}
              <button
                className="ws-secondary"
                disabled={busy}
                onClick={() => setCancel(true)}
              >
                Cancel call
              </button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

export function Calls({
  gateway,
  catalog,
  demo,
  referral,
  book,
}: {
  gateway: CallGateway;
  catalog?: Catalog;
  demo: boolean;
  referral?: boolean;
  book?: () => void;
}) {
  const [data, setData] = useState<CallData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const therapist = !catalog;
  useEffect(() => {
    let alive = true;
    setError("");
    gateway
      .list()
      .then((v) => {
        if (alive) setData(v);
      })
      .catch((e) => {
        if (alive) setError(errorMessage(e));
      });
    return () => {
      alive = false;
    };
  }, [gateway, attempt]);
  async function change(id: string, status: Exclude<CallStatus, "REQUESTED">) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await gateway.change(id, status);
      setData(
        (d) =>
          d && {
            ...d,
            calls: d.calls.map((c) => (c.id === id ? { ...c, status } : c)),
          },
      );
      setMessage(
        status === "CANCELLED"
          ? "Call cancelled."
          : status === "CONFIRMED"
            ? "Call confirmed."
            : "Call marked complete.",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const refresh = () => setAttempt((i) => i + 1);
  const canBook = catalog && data?.calls.every((c) => c.status === "CANCELLED");
  return (
    <div className="ic-wrap">
      <div className="ic-row">
        <div>
          <h1>
            {referral
              ? "Referrals"
              : therapist
                ? "Intro calls"
                : "Book a free call"}
          </h1>
          {!referral && (
            <p className="ws-muted">
              {therapist
                ? "Confirm requests and call patients at the agreed time."
                : "Discuss your needs and visit pricing in a free introductory call."}
            </p>
          )}
        </div>
        {!referral && (
          <button className="ws-secondary" disabled={busy} onClick={refresh}>
            <RefreshCw />
            Refresh calls
          </button>
        )}
      </div>
      {error && (
        <div role="alert" className="ws-alert">
          {error}{" "}
          <button className="ws-link" onClick={refresh}>
            Try again
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="ic-message">
          {message}
        </p>
      )}
      {!data && !error && <p role="status">Loading…</p>}
      {data &&
        (referral ? (
          <Referral code={data.referralCode!} demo={demo} />
        ) : (
          <div className={therapist ? "ic-list" : "ic-layout"}>
            <div className="ic-list">
              {canBook && (
                <CallForm
                  gateway={gateway}
                  catalog={catalog}
                  demo={demo}
                  onBooked={(call) => {
                    setData({ ...data, calls: [call, ...data.calls] });
                    setMessage("Request sent. Check here for confirmation.");
                    window.scrollTo(0, 0);
                  }}
                />
              )}
              {therapist && !data.calls.length && (
                <div className="ws-empty">
                  No introductory calls assigned to you yet.
                </div>
              )}
              {data.calls.map((c) => (
                <CallCard
                  key={c.id}
                  call={c}
                  therapist={therapist}
                  busy={busy}
                  demo={demo}
                  change={(s) => void change(c.id, s)}
                />
              ))}
            </div>
            {!therapist && (
              <aside className="ws-panel ic-info">
                <div className="ic-icon">
                  <PhoneCall />
                </div>
                <h2>Free demo call</h2>
                <p>
                  One introductory call per patient. This is a conversation, not
                  a home treatment session.
                </p>
                <hr />
                <h2>{clinicPrice}</h2>
                <h2>{visitPrice}</h2>
                <p>{priceNote}</p>
                <button onClick={book} className="ws-secondary">
                  Book a visit
                </button>
              </aside>
            )}
          </div>
        ))}
    </div>
  );
}
