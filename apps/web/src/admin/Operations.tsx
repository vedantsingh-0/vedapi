import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, CalendarDays, ChevronDown } from "lucide-react";
import { formatVisit, indiaDate, visitStatus } from "@/visits/api";
import {
  useAdminData,
  visitName,
  dateLabel,
  time,
  type Page,
  type Booking,
  type Call,
  type Treatment,
} from "./schedule";
import { Slots } from "./Slots";

type View = "bookings" | "calls" | "slots" | "treatments";
export function BookingItem({ item }: { item: Booking }) {
  const day = indiaDate(Date.parse(item.scheduledStart));
  const params = new URLSearchParams({
    view: "slots",
    date: day,
    provider: item.physiotherapist.id,
    type: item.visitType === "HOME_VISIT" ? "home" : "clinic",
  });
  return (
    <details className="ad-entry">
      <summary>
        <div>
          <strong>{dateLabel(item.scheduledStart)}</strong>
          <small>
            {time(item.scheduledStart)} – {time(item.scheduledEnd)}
          </small>
        </div>
        <div>
          <strong>{item.service.name}</strong>
          <small>
            {item.physiotherapist.displayName} · {visitName(item.visitType)}
          </small>
        </div>
        <span className="ad-state">{visitStatus(item.status)}</span>
        <ChevronDown size={18} />
      </summary>
      <div className="ad-entry-body">
        <dl>
          <div>
            <dt>Booking reference</dt>
            <dd>{item.id}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{item.durationMinutes} minutes</dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>{formatVisit(item.createdAt)} IST</dd>
          </div>
          {item.homeVisit && (
            <div>
              <dt>Home visit status</dt>
              <dd>{visitStatus(item.homeVisit.status)}</dd>
            </div>
          )}
        </dl>
        {item.statusHistory.length > 0 && (
          <div className="ad-history">
            <h3>Status history</h3>
            <ul>
              {item.statusHistory.map((event, idx) => (
                <li key={idx}>
                  {visitStatus(event.toStatus)} · {formatVisit(event.createdAt)}{" "}
                  IST
                </li>
              ))}
            </ul>
          </div>
        )}
        <Link className="admin-link ad-times-link" to={"/admin?" + params}>
          <CalendarDays size={16} />
          Check slots for this date
        </Link>
      </div>
    </details>
  );
}

function BookingList({ revision }: { revision: number }) {
  const [page, go] = useState(1);
  const [date, setDate] = useState("");
  const [status, setStatus] = useState("");
  const params = new URLSearchParams({ page: String(page) });
  if (date) params.set("date", date);
  if (status) params.set("status", status);
  const result = useAdminData<Page<Booking>>("bookings?" + params, revision);
  const options = [
    "REQUESTED",
    "ACCEPTED",
    "CONFIRMED",
    "RESCHEDULED",
    "COMPLETED",
    "DECLINED",
    "CANCELLED",
    "NO_SHOW",
    "EXPIRED",
  ];
  return (
    <>
      <div className="ad-row">
        <h2>Bookings</h2>
        <span>All times in IST</span>
      </div>
      <div className="ad-filters">
        <label>
          Date
          <input
            type="date"
            min="2000-01-01"
            max="2100-12-31"
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              go(1);
            }}
          />
        </label>
        <label>
          Status
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              go(1);
            }}
          >
            <option value="">All statuses</option>
            {options.map((s) => (
              <option key={s} value={s}>
                {s === "ACCEPTED" ? "Accepted" : visitStatus(s)}
              </option>
            ))}
          </select>
        </label>
        {(date || status) && (
          <button
            type="button"
            onClick={() => {
              setDate("");
              setStatus("");
              go(1);
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {result?.error ? (
        <p className="admin-error" role="alert">
          {result.error}
        </p>
      ) : !result?.data ? (
        <p role="status">Loading bookings…</p>
      ) : result.data.items.length ? (
        <section className="ad-entries">
          {result.data.items.map((item) => (
            <BookingItem key={item.id} item={item} />
          ))}
        </section>
      ) : (
        <p className="ad-empty">No bookings match these filters.</p>
      )}
      {result?.data && (
        <Pages current={page} pages={result.data.pages} go={go} />
      )}
    </>
  );
}

function Pages({
  current,
  pages,
  go,
}: {
  current: number;
  pages: number;
  go: (value: number) => void;
}) {
  if (pages < 2 && current === 1) return null;
  return (
    <div className="ad-row ad-pages">
      <button
        type="button"
        aria-label="Previous page"
        disabled={current <= 1}
        onClick={() => go(current - 1)}
      >
        <ArrowLeft size={16} />
      </button>
      <span>
        Page {current} of {Math.max(current, pages)}
      </span>
      <button
        type="button"
        aria-label="Next page"
        disabled={current >= pages}
        onClick={() => go(current + 1)}
      >
        <ArrowRight size={16} />
      </button>
    </div>
  );
}

function OtherList({
  view,
  revision,
}: {
  view: "calls" | "treatments";
  revision: number;
}) {
  const [page, go] = useState(1);
  const result = useAdminData<Page<Call | Treatment>>(
    view + "?page=" + page,
    revision,
  );
  return (
    <>
      <h2>{view === "calls" ? "Intro calls" : "Active treatments"}</h2>
      {result?.error ? (
        <p className="admin-error" role="alert">
          {result.error}
        </p>
      ) : !result?.data ? (
        <p role="status">Loading…</p>
      ) : !result.data.items.length ? (
        <p className="ad-empty">
          {view === "calls" ? "No intro calls yet." : "No active treatments."}
        </p>
      ) : (
        <div className="ad-entries">
          {result.data.items.map((item) => (
            <div key={item.id} className="ad-entry ad-row ad-other">
              {"preferredAt" in item ? (
                <>
                  <div>
                    <strong>{item.service.name}</strong>
                    <small>{item.physiotherapist.displayName}</small>
                  </div>
                  <span>{formatVisit(item.preferredAt)} IST</span>
                  <span className="ad-state">{visitStatus(item.status)}</span>
                </>
              ) : (
                <>
                  <div>
                    <strong>{item.name}</strong>
                    <small>{visitName(item.visitType)}</small>
                  </div>
                  <span>{item._count.physiotherapists} assigned</span>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {result?.data && (
        <Pages current={page} pages={result.data.pages} go={go} />
      )}
    </>
  );
}

export function Operations({
  view,
  revision,
}: {
  view: View;
  revision: number;
}) {
  const [params] = useSearchParams();
  if (view === "slots")
    return <Slots revision={revision} key={params.toString()} />;
  if (view === "bookings") return <BookingList revision={revision} />;
  return <OtherList key={view} view={view} revision={revision} />;
}
