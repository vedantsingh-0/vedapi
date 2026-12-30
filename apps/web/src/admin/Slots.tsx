import { CheckSearch } from "./WorkDesk";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, CalendarDays, Search } from "lucide-react";
import { indiaDate, visitStatus } from "@/visits/api";
import {
  clock,
  time,
  useAdminData,
  visitName,
  type Provider,
  type Page,
  type Day,
} from "./schedule";

export function DaySummary({ data, home }: { data: Day; home: boolean }) {
  const type = home ? "home" : "clinic";
  const options = data[type];
  const services = data.services.filter(
    (s) => s.visitType === (home ? "HOME_VISIT" : "CLINIC_VISIT"),
  );
  return (
    <div className="ad-day">
      <section className="ad-sheet">
        <h3>Working hours</h3>
        {data.hours.length ? (
          data.hours.map((slot, i) => (
            <p key={i}>
              {clock(slot.startTime)} – {clock(slot.endTime)}
            </p>
          ))
        ) : (
          <p>No working hours set.</p>
        )}
        <h3>Unavailable</h3>
        {data.blocks.map((slot, i) => (
          <p key={i}>
            {slot.startTime || slot.endTime
              ? clock(slot.startTime ?? "00:00") +
                " – " +
                clock(slot.endTime ?? "24:00")
              : "All day"}{" "}
            · Blocked
          </p>
        ))}
        {data.reserved.map((visit, i) => (
          <p key={i}>
            {time(visit.scheduledStart)} – {time(visit.scheduledEnd)} ·{" "}
            {visitName(visit.visitType)} · {visitStatus(visit.status)}
          </p>
        ))}
        {data.calls?.map((call, i) => (
          <p key={"call" + i}>
            {time(call.scheduledStart)} – {time(call.scheduledEnd)} · Confirmed
            intro call
          </p>
        ))}
        {!data.blocks.length &&
          !data.reserved.length &&
          !data.calls?.length && <p>No bookings or blocks on this date.</p>}
      </section>
      <section className="ad-sheet">
        <h3>Available start times</h3>
        {!data.ready[type] ? (
          <p>
            {!services.length
              ? "No active treatments for this visit type."
              : home
                ? "No home service area configured."
                : "No active clinic with an address."}
          </p>
        ) : options.length ? (
          <ul className="ad-times">
            {options.map((t) => (
              <li key={t}>{clock(t)}</li>
            ))}
          </ul>
        ) : (
          <p>No remaining start times for this date. Choose another day.</p>
        )}
        <p>
          These are open times, not reservations.{" "}
          {home
            ? "The patient’s address must also be covered."
            : "The patient must be eligible for this clinic."}
        </p>
        <details className="ad-services">
          <summary>{services.length} treatments for this visit type</summary>
          <ul>
            {services.map((service) => (
              <li key={service.name}>{service.name}</li>
            ))}
          </ul>
          {home && data.areas.length > 0 && (
            <p>
              Service areas:{" "}
              {data.areas
                .map((a) =>
                  [a.name, a.city, a.postalCode].filter(Boolean).join(", "),
                )
                .join(" · ")}
            </p>
          )}
        </details>
      </section>
    </div>
  );
}

export function Slots({ revision }: { revision: number }) {
  const [params] = useSearchParams();
  const [date, setDate] = useState(params.get("date") || indiaDate());
  const [choice, setChoice] = useState(params.get("provider") || "");
  const [type, setType] = useState(
    params.get("type") === "clinic" ? "clinic" : "home",
  );
  const [name, setName] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const people = useAdminData<Page<Provider>>(
    "providers?" + new URLSearchParams({ name: keyword, page: String(page) }),
    revision,
  );
  const list = people?.data?.items ?? [];
  const selected = choice || list[0]?.id;
  const result = useAdminData<Day>(
    selected && date
      ? "slots?" + new URLSearchParams({ provider: selected, date })
      : "",
    revision,
  );
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setKeyword(name.trim());
    setPage(1);
    setChoice("");
  }
  function changePage(next: number) {
    setChoice("");
    setPage(next);
  }
  return (
    <>
      <div className="ad-row">
        <h2>Available slots</h2>
        <span>All times in IST</span>
      </div>
      <div className="ad-filters">
        <label>
          Physiotherapist
          <select
            value={selected ?? ""}
            onChange={(event) => setChoice(event.target.value)}
          >
            {selected && !list.some((p) => p.id === selected) && (
              <option value={selected}>
                {result?.data?.provider.displayName ||
                  "Selected physiotherapist"}
              </option>
            )}
            {!selected && <option value="">Choose a physiotherapist</option>}
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input
            type="date"
            min="2000-01-01"
            max="2100-12-31"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <div className="ad-tabs" role="group" aria-label="Visit type">
          <button
            type="button"
            aria-pressed={type === "home"}
            onClick={() => setType("home")}
          >
            Home · 45 min
          </button>
          <button
            type="button"
            aria-pressed={type === "clinic"}
            onClick={() => setType("clinic")}
          >
            Clinic · 30 min
          </button>
        </div>
      </div>
      {people?.data && (people.data.pages > 1 || keyword) && (
        <div className="ad-row ad-controls">
          <form onSubmit={search}>
            <input
              type="search"
              maxLength={100}
              placeholder="Find a physiotherapist"
              aria-label="Find a physiotherapist"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button aria-label="Search">
              <Search size={17} />
            </button>
          </form>
          {people.data.pages > 1 && (
            <div className="ad-row ad-pages">
              <button
                type="button"
                aria-label="Previous clinicians"
                disabled={page === 1}
                onClick={() => changePage(page - 1)}
              >
                <ArrowLeft size={16} />
              </button>
              <span>
                {page} of {people.data.pages}
              </span>
              <button
                type="button"
                aria-label="Next clinicians"
                disabled={page === people.data.pages}
                onClick={() => changePage(page + 1)}
              >
                <ArrowRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
      {result?.error || people?.error ? (
        <p className="admin-error" role="alert">
          {result?.error || people?.error}
        </p>
      ) : !date ? (
        <p>
          <CalendarDays size={16} /> Choose a date.
        </p>
      ) : !selected && people?.data ? (
        <p>No approved physiotherapists found.</p>
      ) : !result?.data ? (
        <p role="status">Loading availability…</p>
      ) : (
        <>
          <DaySummary data={result.data} home={type === "home"} />
          <CheckSearch
            key={selected + date + type}
            provider={selected}
            date={date}
            home={type === "home"}
            revision={revision}
          />
        </>
      )}
    </>
  );
}
