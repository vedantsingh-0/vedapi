import { useRunningLate } from "@/visits/useRunningLate";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  FileText,
  House,
  Hospital,
  MapPin,
  Plus,
  UserRound,
} from "lucide-react";
import { Avatar, Modal, SearchBox } from "@/workspace/ui";
import { dayKey, formatDay, shortDate, time } from "@/workspace/model";
import {
  errorMessage,
  clinicText,
  visitStatus,
  type Visit,
} from "@/visits/api";
import { addressText, type PatientGateway } from "./gateway";
import {
  canCancel,
  closed,
  dateOf,
  divide,
  homeSteps,
  matches,
  start,
  stepOf,
} from "./model";
import type { SessionNote } from "@/schedule/notes-api";

export function Status({ visit }: { visit: Visit }) {
  const late = useRunningLate(
    visit.status,
    start(visit),
    visit.type !== "Clinic" && !visit.holiday,
  );
  if (visit.holiday) return <span className="ws-status s-LATE">On holiday</span>;
  return (
    <span className={"ws-status s-" + (late ? "LATE" : visit.status)}>
      {late ? "Running late" : visitStatus(visit.status)}
    </span>
  );
}
export function VisitRows({
  visits,
  open,
  rebook,
  empty,
  notes = false,
}: {
  visits: Visit[];
  open: (v: Visit) => void;
  rebook?: (v: Visit) => void;
  empty: string;
  notes?: boolean;
}) {
  if (!visits.length) return <div className="ws-empty">{empty}</div>;
  return (
    <div className="pt-rows">
      {visits.map((v) => {
        const date = dateOf(v),
          b = v.booking;
        return (
          <div className="pt-row-wrap" key={v.bookingId}>
          <button className="pt-row" onClick={() => open(v)}>
            <span className="pt-date">
              <strong>{Number(date.slice(-2))}</strong>
              {formatDay(date, { month: "short" })}
            </span>
            <span className="pt-row-main">
              <strong>{b.service.name}</strong>
              <small>
                {b.physiotherapist.displayName} · {v.type ?? "Home"}
              </small>
            </span>
            <span className="pt-row-time">
              <Clock3 />
              {time(start(v))}
            </span>
            {notes ? (
              <span className="ws-link">
                <FileText />
                View notes
              </span>
            ) : (
              <Status visit={v} />
            )}
            <ChevronRight className="pt-arrow" />
          </button>
          {rebook && !notes && closed(v) && Date.parse(start(v)) < Date.now() && (
            <button className="ws-secondary pt-rebook" onClick={() => rebook(v)}
              aria-label={"Rebook " + b.service.name + " with " + b.physiotherapist.displayName + " on " + formatDay(date)}>
              Rebook
            </button>
          )}
          </div>
        );
      })}
    </div>
  );
}
export function Visits({
  visits,
  now,
  open,
  rebook,
  notes = false,
  book,
}: {
  visits: Visit[];
  now: number;
  open: (v: Visit) => void;
  rebook: (v: Visit) => void;
  notes?: boolean;
  book: () => void;
}) {
  const [filter, setFilter] = useState("Upcoming");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const { upcoming, past, completed } = divide(visits, now);
  const list = (
    notes
      ? completed
      : filter === "Upcoming"
        ? upcoming
        : filter === "History"
          ? past
          : visits.slice().reverse()
  ).filter((v) => matches(v, query));
  const pages = Math.ceil(list.length / 10),
    current = Math.min(page, pages || 1);
  return (
    <>
      <div className="ws-page-head pt-title">
        <div>
          <h1>{notes ? "Session notes" : "Appointments"}</h1>
          <p className="ws-muted">
            {notes
              ? "Choose a completed session to read your physiotherapist’s notes."
              : "Home and clinic visits · India time (IST)"}
          </p>
        </div>
        {!notes && (
          <button className="ws-button" onClick={book}>
            <Plus />
            Book a visit
          </button>
        )}
      </div>
      <section className="ws-panel">
        <div className="ws-panel-head pt-filters">
          {!notes && (
            <div className="pt-tabs">
              {["Upcoming", "History", "All"].map((f) => (
                <button
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f);
                    setPage(1);
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
          )}
          <SearchBox
            query={query}
            setQuery={(q) => {
              setQuery(q);
              setPage(1);
            }}
            placeholder="Search by service or therapist"
          />
        </div>
        <VisitRows
          visits={list.slice((current - 1) * 10, current * 10)}
          open={open}
          rebook={rebook}
          notes={notes}
          empty={
            query.trim()
              ? "No matching visits."
              : notes
                ? "Your completed sessions will appear here."
                : filter === "History"
                  ? "No past visits yet."
                  : "No appointments to show."
          }
        />
        {pages > 1 && (
          <div className="ws-row pt-pagination">
            <button
              className="ws-secondary"
              disabled={current === 1}
              onClick={() => setPage(current - 1)}
            >
              Previous
            </button>
            <span>
              {current} of {pages}
            </span>
            <button
              className="ws-secondary"
              disabled={current === pages}
              onClick={() => setPage(current + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </>
  );
}
function Notes({ visit, gateway }: { visit: Visit; gateway: PatientGateway }) {
  const [notes, setNotes] = useState<SessionNote[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    gateway
      .notes(visit.bookingId)
      .then((result) => {
        if (active) setNotes(result);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [gateway, visit.bookingId, retry]);
  return (
    <section className="pt-notes">
      <h3>Session notes</h3>
      {error ? (
        <p role="alert">
          {error}{" "}
          <button className="ws-link" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </p>
      ) : !notes ? (
        <p role="status">Loading notes…</p>
      ) : notes.length === 0 ? (
        <p className="ws-muted">No notes have been added for this visit yet.</p>
      ) : (
        notes.map((n) => (
          <article key={n.id}>
            <small>
              Recorded {shortDate(n.createdAt)} · {time(n.createdAt)} IST
            </small>
            {(
              [
                ["What you shared", n.subjective],
                ["Observations", n.objective],
                ["Assessment", n.assessment],
                ["Next steps", n.plan],
              ] as const
            ).map(([title, content]) => (
              <div key={title}>
                <h4>{title}</h4>
                <p>{content}</p>
              </div>
            ))}
          </article>
        ))
      )}
    </section>
  );
}
export function Detail({
  visit,
  gateway,
  close,
  cancel,
  track,
  book,
}: {
  visit: Visit;
  gateway: PatientGateway;
  close: () => void;
  cancel: () => void;
  track: () => void;
  book: () => void;
}) {
  const b = visit.booking,
    step = stepOf(visit),
    clinic = visit.type === "Clinic";
  return (
    <Modal title="Appointment details" onClose={close}>
      <div className="pt-detail">
        <div className="ws-row">
          <h2>{b.service.name}</h2>
          <Status visit={visit} />
        </div>
        <p>
          <UserRound />
          {b.physiotherapist.displayName}
        </p>
        <p>
          <CalendarDays />
          {formatDay(dateOf(visit))}
        </p>
        <p>
          <Clock3 />
          {time(start(visit))} IST · {b.durationMinutes} minutes
        </p>
        <p>
          {clinic ? <Hospital /> : <MapPin />}
          {clinic
            ? clinicText(b.clinic)
            : b.patientAddress
              ? addressText(b.patientAddress)
              : "Address unavailable"}
        </p>
      </div>
      {!clinic && visit.status === "ON_THE_WAY" && (
        <button onClick={track} className="ws-button">
          Visit updates
        </button>
      )}
      {visit.holiday && <div className="ws-alert" role="status">
        Your physiotherapist is on holiday on this date. A replacement is needed. Please wait for confirmation.
      </div>}
      {!visit.holiday && !clinic && step >= 0 && (
        <ol className="pt-steps" aria-label="Visit progress">
          {homeSteps.map((s, i) => (
            <li
              key={s}
              className={i <= step ? "done" : ""}
              aria-current={i === step ? "step" : undefined}
            >
              <span>{i <= step && <Check />}</span>
              {i === 0 ? "Request sent" : visitStatus(s)}
            </li>
          ))}
        </ol>
      )}
      {!visit.holiday && step === 0 && !clinic && (
        <p className="ws-muted">
          Your therapist still needs to accept this request.
        </p>
      )}
      {visit.status === "COMPLETED" && (
        <Notes visit={visit} gateway={gateway} />
      )}
      <div className="ws-actions">
        {closed(visit) && Date.parse(start(visit)) < Date.now() && (
          <button className="ws-button" onClick={book}>
            Rebook
          </button>
        )}
        {canCancel(visit) && (
          <button onClick={cancel} className="ws-secondary pt-danger">
            Cancel visit
          </button>
        )}
        <button className="ws-secondary" onClick={close}>
          Close
        </button>
      </div>
    </Modal>
  );
}
export function NextVisit({
  visits,
  now,
  open,
  book,
}: {
  visits: Visit[];
  now: number;
  open: (v: Visit) => void;
  book: () => void;
}) {
  const next = divide(visits, now).upcoming[0];
  const day = next ? dateOf(next) : dayKey(now);
  const at = next?.booking;
  return (
    <section className="ws-panel pt-next">
      <div className="ws-panel-head">
        <h2>Next appointment</h2>
        {next && <Status visit={next} />}
      </div>
      {next && at ? (
        <div className="pt-next-body">
          <div className="pt-next-time">
            <div className="pt-date">
              <strong>{Number(day.slice(-2))}</strong>
              {formatDay(day, { month: "short" })}
            </div>
            <div>
              <h3>
                {formatDay(day, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                })}
              </h3>
              <p>
                {time(start(next))} IST · {at.durationMinutes} min
              </p>
            </div>
          </div>
          <div className="pt-next-info">
            <h3>{at.service.name}</h3>
            <p>
              <Avatar
                name={at.physiotherapist.displayName.replace(/^Dr\.\s*/i, "")}
              />
              {at.physiotherapist.displayName}
            </p>
            <p>
              {next.type === "Clinic" ? <Hospital /> : <House />}
              {next.type === "Clinic"
                ? at.clinic?.name || "Clinic visit"
                : at.patientAddress
                  ? "Home visit · " +
                    [at.patientAddress.locality, at.patientAddress.city]
                      .filter(Boolean)
                      .join(", ")
                  : "Home visit"}
            </p>
          </div>
          {next.holiday && <p className="ws-alert">Replacement needed. Please wait for confirmation.</p>}
          <button className="ws-secondary" onClick={() => open(next)}>
            View appointment <ArrowRight />
          </button>
        </div>
      ) : (
        <div className="pt-next-body">
          <p>No upcoming appointments.</p>
          <button className="ws-link" onClick={book}>
            Find a physiotherapist <ArrowRight />
          </button>
        </div>
      )}
    </section>
  );
}
