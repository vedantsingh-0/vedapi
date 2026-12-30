import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  PhoneCall,
  RefreshCw,
  LogOut,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
} from "lucide-react";
import { api, ApiError } from "@/api/client";
import type { AuthUser } from "@/auth/context";
import { indiaDate } from "@/visits/api";
import { Brand } from "./Brand";
import { dateLabel, time, clock } from "./schedule";

export type Callback = {
  id: string;
  status: "REQUESTED" | "CONFIRMED";
  preferredAt: string;
  conflict: boolean;
  phone: string;
  patient: { firstName: string; lastName: string };
  physiotherapist: { displayName: string };
  service: { name: string };
};
type Queue = { calls: Callback[]; pages: number; total: number };
function errorText(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "Could not connect. Refresh to check the latest status.";
}
const times = Array.from(
  { length: 18 },
  (_, i) =>
    String(9 + Math.floor(i / 2)).padStart(2, "0") + (i % 2 ? ":30" : ":00"),
);

export function CallRow({
  call,
  refresh,
}: {
  call: Callback;
  refresh: (message: string) => void;
}) {
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const past = Date.parse(call.preferredAt) <= Date.now();
  const requested = call.status === "REQUESTED";
  const caller =
    call.patient.firstName === call.patient.lastName
      ? call.patient.firstName
      : call.patient.firstName + " " + call.patient.lastName;
  async function update(
    status: "CONFIRMED" | "COMPLETED" | "CANCELLED",
    preferredAt?: string,
  ) {
    if (
      busy ||
      (status === "CANCELLED" &&
        !window.confirm(
          "Cancel the intro call for " +
            caller +
            "? This does not cancel a visit.",
        ))
    )
      return;
    setError("");
    setBusy(true);
    try {
      await api.patch("/api/reception/calls/" + encodeURIComponent(call.id), {
        status,
        expectedAt: call.preferredAt,
        ...(preferredAt ? { preferredAt, patientAgreed: true } : {}),
      });
      refresh(
        status === "CONFIRMED"
          ? "Call confirmed for " + caller + "."
          : status === "COMPLETED"
            ? "Call marked complete."
            : "Call cancelled.",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const start = new Date(
      values.get("date") + "T" + values.get("time") + ":00+05:30",
    );
    if (
      !Number.isFinite(+start) ||
      +start <= Date.now() ||
      +start === Date.parse(call.preferredAt)
    ) {
      setError("Choose a different future time.");
      return;
    }
    void update("CONFIRMED", start.toISOString());
  }
  return (
    <article className="ad-sheet rc-call">
      <div className="ad-row">
        <h2>{caller}</h2>
        <span className={"ad-state" + (requested ? " ad-awaiting" : "")}>
          {requested ? "Requested" : "Confirmed"}
        </span>
      </div>
      <div className="rc-details">
        <div>
          <small>Callback number</small>
          <a className="admin-link" href={"tel:+91" + call.phone}>
            <PhoneCall size={17} /> +91 {call.phone}
          </a>
        </div>
        <div>
          <small>Call time · IST</small>
          <strong>
            {dateLabel(call.preferredAt)} · {time(call.preferredAt)}
          </strong>
        </div>
        <div>
          <small>{call.service.name}</small>
          <strong>{call.physiotherapist.displayName}</strong>
        </div>
      </div>
      {call.conflict && (
        <p className="rc-warning" role="alert">
          This call overlaps a visit. Agree on a different time with the
          patient.
        </p>
      )}
      {past && requested && (
        <p className="rc-warning">
          The requested time has passed. Arrange another time or cancel the
          call.
        </p>
      )}
      {moving ? (
        <form onSubmit={move}>
          <div className="ad-filters">
            <label>
              New date
              <input
                name="date"
                required
                type="date"
                min={indiaDate(Date.now())}
                max={indiaDate(Date.now() + 30 * 86400000)}
                defaultValue={
                  past
                    ? indiaDate(Date.now())
                    : indiaDate(+new Date(call.preferredAt))
                }
              />
            </label>
            <label>
              Time (IST)
              <select name="time" required defaultValue="">
                <option value="">Choose a time</option>
                {times.map((t) => (
                  <option key={t} value={t}>
                    {clock(t)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="ad-check">
            <input type="checkbox" required />
            The patient agreed to this new time.
          </label>
          <div className="ad-actions">
            <button type="submit" disabled={busy} className="primary">
              Confirm new time
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMoving(false);
                setError("");
              }}
            >
              Back
            </button>
          </div>
        </form>
      ) : (
        <div className="ad-actions">
          {requested && !past && !call.conflict && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => void update("CONFIRMED")}
            >
              Confirm call
            </button>
          )}
          {!requested && past && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => void update("COMPLETED")}
            >
              Mark completed
            </button>
          )}
          <button
            type="button"
            className="admin-link"
            disabled={busy}
            onClick={() => {
              setMoving(true);
              setError("");
            }}
          >
            <CalendarDays size={16} />
            Change time
          </button>
          <button
            type="button"
            className="ad-reject"
            disabled={busy}
            onClick={() => void update("CANCELLED")}
          >
            Cancel call
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="admin-error">
          {error}
        </p>
      )}
    </article>
  );
}

export function Reception({
  user,
  logout,
  busy,
}: {
  user: AuthUser;
  logout: () => Promise<void>;
  busy: boolean;
}) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Queue>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  function refresh(message = "") {
    setNotice(message);
    setRevision((n) => n + 1);
  }
  useEffect(() => {
    let cancelled = false;
    setData(undefined);
    setError("");
    void api
      .get<Queue>("/api/reception/calls?page=" + page)
      .then((result) => {
        if (cancelled) return;
        if (page > 1 && !result.calls.length) {
          setPage(page - 1);
          return;
        }
        setData(result);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [page, revision]);
  return (
    <main className="vedapi ad-desk">
      <header>
        <div className="ad-width ad-row">
          <Brand />
          <div className="ad-row">
            {user.role === "PLATFORM_ADMIN" && (
              <Link className="admin-link" to="/admin?view=calls">
                <ArrowLeft size={16} />
                Administration
              </Link>
            )}
            <span>{user.email}</span>
            <button disabled={busy} onClick={() => void logout()}>
              <LogOut size={17} />
              Sign out
            </button>
          </div>
        </div>
      </header>
      <div className="ad-width ad-main">
        <div className="ad-row ad-heading">
          <h1>Receptionist</h1>
          <button onClick={() => refresh()}>
            <RefreshCw size={16} />
            Refresh
          </button>
        </div>
        <div className="ad-row ad-controls">
          <h2>Intro calls{data ? " · " + data.total : ""}</h2>
          <p>30-minute slots · India time</p>
        </div>
        {notice && (
          <p role="status" className="ad-notice">
            {notice}
          </p>
        )}
        {error ? (
          <p className="admin-error" role="alert">
            {error}
          </p>
        ) : !data ? (
          <p role="status">Loading calls…</p>
        ) : !data.calls.length ? (
          <p className="ad-empty">No open calls.</p>
        ) : (
          <div className="ad-entries">
            {data.calls.map((c) => (
              <CallRow key={c.id} call={c} refresh={refresh} />
            ))}
          </div>
        )}
        {data && data.pages > 1 && (
          <div className="ad-row ad-pages">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <ArrowLeft size={16} />
              Previous
            </button>
            <span>
              {page} of {data.pages}
            </span>
            <button
              disabled={page >= data.pages}
              onClick={() => setPage(page + 1)}
            >
              Next
              <ArrowRight size={16} />
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
