import { awaitingSession, useRunningLate } from "@/visits/useRunningLate";
import {
  CalendarDays,
  House,
  Hospital,
  CircleCheck,
  ChevronRight,
  ChevronLeft,
  Clock3,
} from "lucide-react";
import { useState } from "react";
import {
  dayKey,
  dayTitle,
  displayName,
  formatDay,
  inactive,
  pending,
  shift,
  summary,
  time,
  shortDate,
  type Appointment,
  type Filter,
} from "./model";
import { Calendar, Avatar, VisitList, Filters, VisitType } from "./ui";

type Props = {
  name: string;
  today: string;
  date: string;
  visits: Appointment[];
  overview: boolean;
  incomplete: boolean;
  select: (date: string) => void;
  open: (v: Appointment) => void;
  schedule: () => void;
  requests: () => void;
};
function Greeting({
  name,
  date,
  today,
  visits,
  open,
  incomplete,
  schedule,
}: Props) {
  const next =
    visits.find((v) => v.status === "IN_SESSION") ??
    visits.find(
      (v) =>
        v.status !== "HOLIDAY" &&
        !inactive(v) &&
        !pending(v) &&
        v.status !== "COMPLETED" &&
        (Date.parse(v.end) > Date.now() ||
          (v.type === "Home" && awaitingSession(v.status))),
    );
  const late = useRunningLate(
    next?.status ?? "",
    next?.start ?? "",
    next?.type === "Home",
  );
  const first = name.trim().split(/\s+/)[0];
  const h = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: "Asia/Kolkata",
    }).format(new Date()),
  );
  const salutation =
    h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const greeting =
    first && first.length <= 18 ? salutation + ", " + first : salutation;
  return (
    <section className="ws-hero">
      <div className="ws-hero-image" aria-hidden="true" />
      <div className="ws-hello">
        <div className="ws-date">
          <CalendarDays />
          {formatDay(date)}
        </div>
        <h1>{date === today ? greeting : dayTitle(date, today)}</h1>
        {next ? (
          <button className="ws-next" onClick={() => open(next)}>
            <span className="ws-next-mark">
              <Clock3 />
            </span>
            <span>
              <small>
                {late
                  ? "Running late"
                  : next.status === "IN_SESSION"
                    ? "In session"
                    : "Next appointment"}
              </small>
              <strong>
                {time(next.start)} · {displayName(next.patient)}
              </strong>
            </span>
            <ChevronRight />
          </button>
        ) : (
          <button className="ws-button" onClick={schedule}>
            {incomplete ? "Review schedule" : "View schedule"}
            <CalendarDays />
          </button>
        )}
      </div>
    </section>
  );
}
function Totals({
  visits,
  filter,
  choose,
  done,
  onDone,
}: {
  visits: Appointment[];
  filter: Filter;
  choose: (v: Filter) => void;
  done: boolean;
  onDone: () => void;
}) {
  const data = summary(visits);
  const cards = [
    {
      label: "Appointments",
      id: "All",
      value: data.total,
      icon: CalendarDays,
      tone: "green",
    },
    {
      label: "Home visits",
      id: "Home",
      value: data.home,
      icon: House,
      tone: "blue",
    },
    {
      label: "Clinic visits",
      id: "Clinic",
      value: data.clinic,
      icon: Hospital,
      tone: "violet",
    },
    {
      label: "Completed",
      id: "Done",
      value: data.done,
      icon: CircleCheck,
      tone: "orange",
    },
  ] as const;
  return (
    <div className="ws-totals">
      {cards.map(({ id, label, value, icon: Icon, tone }) => (
        <button
          key={id}
          className={"ws-stat " + tone}
          aria-pressed={id === "Done" ? done : filter === id && !done}
          onClick={() => (id === "Done" ? onDone() : choose(id))}
        >
          <span className="ws-stat-icon">
            <Icon />
          </span>
          <span>
            <small>{label}</small>
            <strong>{value}</strong>
          </span>
          {id === "Done" && data.total > 0 && (
            <span
              aria-hidden="true"
              className="ws-ring"
              style={{
                background:
                  "conic-gradient(#0f936f " +
                  (100 * value) / data.total +
                  "%,#e4eee9 0)",
              }}
            />
          )}
        </button>
      ))}
    </div>
  );
}
function Requests({
  items,
  open,
  all,
}: {
  items: Appointment[];
  open: (v: Appointment) => void;
  all: () => void;
}) {
  return (
    <section className="ws-panel ws-requests">
      <div className="ws-panel-head">
        <h2>New requests</h2>
        <button className="ws-link" onClick={all}>
          View all
        </button>
      </div>
      {items.length === 0 ? (
        <div className="ws-empty">
          <CircleCheck />
          No pending requests.
        </div>
      ) : (
        items.slice(0, 3).map((v) => (
          <button className="ws-request" onClick={() => open(v)} key={v.id}>
            <Avatar name={displayName(v.patient)} />
            <span className="ws-person">
              <strong>{displayName(v.patient)}</strong>
              <small>
                {shortDate(v.start)} · {time(v.start)}
              </small>
            </span>
            <VisitType visit={v} />
            <ChevronRight className="ws-chevron" />
          </button>
        ))
      )}
    </section>
  );
}
export default function Today(props: Props) {
  const { today, date, visits, overview, open, select, requests, schedule } =
    props;
  const [filter, setFilter] = useState<Filter>("All");
  const [done, setDone] = useState(false);
  const [week, setWeek] = useState(false);
  const activeDay = visits.filter((v) => dayKey(v.start) === date);
  const days = Array.from({ length: 7 }, (_, i) => shift(date, i));
  const start = week ? days[0] : date;
  const end = week ? days[6] : date;
  const subset = visits.filter(
    (v) => dayKey(v.start) >= start && dayKey(v.start) <= end,
  );
  const filtered = subset.filter((v) =>
    done ? v.status === "COMPLETED" : filter === "All" || v.type === filter,
  );
  const title = dayTitle(date, today);
  function byKind(f: Filter) {
    setDone(false);
    setFilter(f);
  }
  return (
    <>
      {overview ? (
        <Greeting {...props} visits={activeDay} />
      ) : (
        <div className="ws-row ws-page-head">
          <div>
            <h1>Schedule</h1>
            <p className="ws-muted">{formatDay(date)}</p>
          </div>
          <div className="ws-filters" role="group" aria-label="Schedule range">
            <button aria-pressed={!week} onClick={() => setWeek(false)}>
              Day
            </button>
            <button aria-pressed={week} onClick={() => setWeek(true)}>
              7 days
            </button>
          </div>
        </div>
      )}
      <Totals
        visits={subset}
        filter={filter}
        done={done}
        choose={byKind}
        onDone={() => {
          setFilter("All");
          setDone(!done);
        }}
      />
      <div className="ws-columns">
        <section className="ws-panel ws-agenda">
          <div className="ws-panel-head">
            <h2>
              {week
                ? formatDay(start, { day: "numeric", month: "short" }) +
                  " – " +
                  formatDay(end, { day: "numeric", month: "short" })
                : title === "Today" ||
                    title === "Tomorrow" ||
                    title === "Yesterday"
                  ? title + "’s schedule"
                  : "Schedule · " + title}
            </h2>
            <div className="ws-row ws-small-gap">
              <button
                className="ws-icon"
                aria-label={week ? "Previous week" : "Previous day"}
                onClick={() => select(shift(date, week ? -7 : -1))}
              >
                <ChevronLeft />
              </button>
              <button
                className="ws-icon"
                aria-label={week ? "Next week" : "Next day"}
                onClick={() => select(shift(date, week ? 7 : 1))}
              >
                <ChevronRight />
              </button>
            </div>
          </div>
          <div className="ws-panel-tools">
            <Filters filter={filter} set={byKind} />
            {done && (
              <button className="ws-link" onClick={() => setDone(false)}>
                Clear completed filter
              </button>
            )}
            {!done && overview && (
              <button className="ws-link" onClick={schedule}>
                Full schedule
              </button>
            )}
          </div>
          {week && filtered.length ? (
            days.map((d) => {
              const group = filtered.filter((v) => dayKey(v.start) === d);
              return group.length ? (
                <div key={d}>
                  <h3 className="ws-day-title">{formatDay(d)}</h3>
                  <VisitList visits={group} open={open} />
                </div>
              ) : null;
            })
          ) : (
            <VisitList
              visits={filtered}
              open={open}
              empty={
                done
                  ? "No completed appointments."
                  : filter === "All"
                    ? "No appointments in this period."
                    : "No " + filter.toLowerCase() + " visits in this period."
              }
            />
          )}
        </section>
        <aside className="ws-aside">
          <Calendar today={today} date={date} visits={visits} select={select} />
          <Requests items={visits.filter(pending)} open={open} all={requests} />
        </aside>
      </div>
    </>
  );
}
