import { useRunningLate } from "@/visits/useRunningLate";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  House,
  Hospital,
  Search,
  X,
} from "lucide-react";
import {
  changeMonth,
  dayKey,
  daysInGrid,
  displayName,
  formatDay,
  initials,
  monthStart,
  shortDate,
  statuses,
  time,
  type Appointment,
  type Filter,
} from "./model";

export function Avatar({ name }: { name: string }) {
  const colors = ["mint", "peach", "sky", "violet", "sand"];
  const tone = colors[(name.charCodeAt(0) || 0) % colors.length];
  return (
    <span className={"ws-avatar " + tone} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={"ws-modal" + (wide ? " ws-wide" : "")}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ws-modal-inner">
        <div className="ws-modal-head">
          <h2>{title}</h2>
          <button className="ws-icon" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        <div className="ws-modal-body">{children}</div>
      </div>
    </dialog>
  );
}
export function SearchBox({
  query,
  setQuery,
  placeholder,
}: {
  query: string;
  setQuery: (q: string) => void;
  placeholder: string;
}) {
  return (
    <div className="ws-search">
      <Search />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
    </div>
  );
}
export function VisitStatus({ visit }: { visit: Appointment }) {
  const late = useRunningLate(visit.status, visit.start, visit.type === "Home");
  return (
    <span className={"ws-status s-" + (late || visit.status === "HOLIDAY" ? "LATE" : visit.status)}>
      {late
        ? "Running late"
        : (statuses[visit.status] ?? visit.status.replace(/_/g, " "))}
    </span>
  );
}
export function VisitType({ visit }: { visit: Appointment }) {
  const Icon = visit.type === "Home" ? House : Hospital;
  return (
    <span className={"ws-kind " + visit.type}>
      <Icon />
      {visit.type}
    </span>
  );
}
export function VisitList({
  visits,
  open,
  dates = false,
  empty = "No appointments on this day.",
  showNotes = false,
}: {
  visits: Appointment[];
  open: (v: Appointment) => void;
  dates?: boolean;
  empty?: string;
  showNotes?: boolean;
}) {
  if (!visits.length)
    return (
      <div className="ws-empty">
        <CalendarDays />
        <p>{empty}</p>
      </div>
    );
  return (
    <div className="ws-list">
      {visits.map((v) => (
        <button
          key={v.id}
          type="button"
          className="ws-visit"
          onClick={() => open(v)}
        >
          <span className="ws-visit-time">
            <strong>{time(v.start)}</strong>
            <small>{dates ? shortDate(v.start) : v.minutes + " min"}</small>
          </span>
          <Avatar name={displayName(v.patient)} />
          <span className="ws-person">
            <strong>{displayName(v.patient)}</strong>
            <small>{v.service}</small>
          </span>
          <VisitType visit={v} />
          {showNotes ? (
            <span className="ws-link">View notes</span>
          ) : (
            <VisitStatus visit={v} />
          )}
          <ChevronRight className="ws-chevron" />
        </button>
      ))}
    </div>
  );
}
export function Filters({
  filter,
  set,
}: {
  filter: Filter;
  set: (f: Filter) => void;
}) {
  return (
    <div className="ws-filters" role="group" aria-label="Appointment type">
      {(["All", "Home", "Clinic"] as const).map((f) => (
        <button key={f} aria-pressed={filter === f} onClick={() => set(f)}>
          {f}
        </button>
      ))}
    </div>
  );
}

export function Calendar({
  today,
  date,
  visits,
  select,
}: {
  today: string;
  date: string;
  visits: Pick<Appointment, "start">[];
  select: (date: string) => void;
}) {
  const [month, setMonth] = useState(monthStart(date));
  useEffect(() => setMonth(monthStart(date)), [date]);
  const scheduled = new Set(visits.map((v) => dayKey(v.start)));
  return (
    <section className="ws-panel ws-calendar" aria-label="Calendar">
      <div className="ws-row">
        <h2>{formatDay(month, { month: "long", year: "numeric" })}</h2>
        <div className="ws-row ws-small-gap">
          <button
            className="ws-icon"
            aria-label="Previous month"
            onClick={() => setMonth(changeMonth(month, -1))}
          >
            <ChevronLeft />
          </button>
          <button
            className="ws-icon"
            aria-label="Next month"
            onClick={() => setMonth(changeMonth(month, 1))}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="ws-days">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
          <span key={day}>{day}</span>
        ))}
        {daysInGrid(month).map((key) => (
          <button
            onClick={() => {
              setMonth(monthStart(key));
              select(key);
            }}
            aria-label={
              formatDay(key) + (scheduled.has(key) ? ", appointments" : "")
            }
            aria-pressed={date === key}
            key={key}
            className={[
              monthStart(key) !== month ? "outside" : "",
              key === today ? "today" : "",
              scheduled.has(key) ? "has-visits" : "",
            ].join(" ")}
          >
            {Number(key.slice(-2))}
          </button>
        ))}
      </div>
      <div className="ws-calendar-footer">
        <span>
          <Clock3 />
          India time (IST)
        </span>
        <button
          className="ws-link"
          onClick={() => {
            setMonth(monthStart(today));
            select(today);
          }}
        >
          Today
        </button>
      </div>
    </section>
  );
}
