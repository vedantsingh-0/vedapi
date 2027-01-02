import { useState } from "react";
import { Link } from "react-router-dom";
import { indiaDate, startInstant } from "@/visits/api";
import { pilotLocalities } from "@/visits/localities";
import {
  type Provider,
  type Treatment,
  type Page,
  useAdminData,
  dateLabel,
  time,
  clock,
} from "./schedule";
type Work = {
  awaiting: number;
  pending: number;
  due: number;
  unassigned: number;
  completed: number;
  visits: {
    id: string;
    physiotherapist: Provider;
    service: { name: string };
    scheduledStart: string;
  }[];
  applications: (Provider & {
    registration: boolean;
    academicReviewed: boolean;
  })[];
};
export function WorkDesk({ revision }: { revision: number }) {
  const result = useAdminData<Work>("work", revision);
  if (result?.error)
    return (
      <p role="alert" className="admin-error">
        {result.error}
      </p>
    );
  const data = result?.data;
  if (!data) return <p role="status">Loading staff tasks…</p>;
  return (
    <div className="ad-work">
      <div className="ad-row">
        <h2>Work queue</h2>
        <Link className="admin-link" to="/admin?view=slots">
          Check patient search
        </Link>
      </div>
      <div className="ad-day">
        <section className="ad-sheet">
          <h3>Callbacks due today or overdue: {data.due}</h3>
          <p>{data.unassigned} unassigned · Times in IST</p>
          <Link className="admin-link" to="/receptionist?filter=today">
            Open callback queue
          </Link>
        </section>
        <section className="ad-sheet">
          <h3>Completed visits scheduled today: {data.completed}</h3>
          <p>Only the assigned physiotherapist can accept a visit.</p>
          <Link
            className="admin-link"
            to={"/admin?view=bookings&status=COMPLETED&date=" + indiaDate()}
          >
            Review completed visits
          </Link>
        </section>
        <section className="ad-sheet">
          <h3>Visits awaiting acceptance: {data.awaiting}</h3>
          {data.visits.map((v) => (
            <Link
              className="ad-work-row"
              key={v.id}
              to={
                "/admin?" +
                new URLSearchParams({
                  view: "bookings",
                  status: "ACCEPTED",
                  date: indiaDate(Date.parse(v.scheduledStart)),
                  provider: v.physiotherapist.id,
                })
              }
            >
              <strong>
                {v.physiotherapist.displayName} · {v.service.name}
              </strong>
              <small>
                {dateLabel(v.scheduledStart)} · {time(v.scheduledStart)} IST
              </small>
            </Link>
          ))}
          <Link
            className="admin-link"
            to="/admin?view=bookings&status=ACCEPTED"
          >
            All pending visits
          </Link>
        </section>
        <section className="ad-sheet">
          <h3>Applications pending: {data.pending}</h3>
          {data.applications.map((p) => (
            <Link
              key={p.id}
              className="ad-work-row"
              to={"/admin?" + new URLSearchParams({ applicant: p.id })}
            >
              <strong>{p.displayName}</strong>
              <small>
                {p.registration
                  ? "Review registration"
                  : p.academicReviewed
                    ? "Awaiting registration"
                    : "Review academic details"}
              </small>
            </Link>
          ))}
          <Link className="admin-link" to="/admin">
            All applications
          </Link>
        </section>
      </div>
    </div>
  );
}
type Check = {
  reasons: string[];
  minutes: number;
  availableTimes: string[];
  addressCheck: boolean;
};
export function CheckSearch({
  provider,
  date,
  home,
  revision,
}: {
  provider: string;
  date: string;
  home: boolean;
  revision: number;
}) {
  const [path, setPath] = useState("");
  const [page, setPage] = useState(1);
  const catalog = useAdminData<Page<Treatment>>(
    "treatments?type=" +
      (home ? "HOME_VISIT" : "CLINIC_VISIT") +
      "&page=" +
      page,
    revision,
  );
  const check = useAdminData<Check>(path, revision);
  const data = check?.data;
  return (
    <section className="ad-sheet ad-search-check">
      <h3>Check patient search</h3>
      <p>
        Check this physiotherapist for {dateLabel(startInstant(date, "12:00"))}.
        This does not reserve a slot.
      </p>
      <form
        className="ad-filters"
        onChange={() => setPath("")}
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const params = new URLSearchParams({
            provider,
            service: String(form.get("service")),
            start: startInstant(date, String(form.get("time"))),
          });
          if (home) params.set("locality", String(form.get("locality")));
          setPath("diagnose?" + params);
        }}
      >
        <label>
          Treatment
          <select
            required
            name="service"
            key={page}
            disabled={!catalog?.data?.items.length}
          >
            <option value="">Choose treatment</option>
            {catalog?.data?.items.map((t) => (
              <option value={t.id} key={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        {catalog?.data && catalog.data.pages > 1 && (
          <label>
            Treatment page
            <select
              value={page}
              onChange={(e) => setPage(Number(e.target.value))}
            >
              {Array.from({ length: catalog.data.pages }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {home && (
          <label>
            Locality
            <select name="locality">
              {pilotLocalities.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          Time (IST)
          <input name="time" type="time" required defaultValue="10:00" />
        </label>
        <button type="submit" disabled={!catalog?.data?.items.length}>
          Check match
        </button>
      </form>
      {catalog?.data?.total === 0 && (
        <p>No active treatments for this visit type.</p>
      )}
      {(catalog?.error || check?.error) && (
        <p className="admin-error" role="alert">
          {catalog?.error || check?.error}
        </p>
      )}
      {path && !check && <p role="status">Checking availability…</p>}
      {data && (
        <div role="status" className="ad-match">
          <strong>
            {data.reasons.length
              ? "No match at this time"
              : data.addressCheck
                ? "Check the patient’s PIN code"
                : "Matches these search criteria"}
          </strong>
          {data.reasons.map((r) => (
            <p key={r}>{r}</p>
          ))}
          {data.addressCheck && (
            <p>Availability depends on the full address.</p>
          )}
          {!data.reasons.length && (
            <p>
              Confirm the exact address or clinic eligibility in the patient
              search.
            </p>
          )}
          {data.availableTimes.length > 0 && (
            <p>
              Open {data.minutes}-minute slots before location and treatment
              checks: {data.availableTimes.slice(0, 5).map(clock).join(", ")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
