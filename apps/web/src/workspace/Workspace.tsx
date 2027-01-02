import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import {
  CalendarDays,
  CalendarClock,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeft,
  RefreshCw,
  ArrowLeftRight,
  PhoneCall,
  Navigation,
  Search,
  Users,
  UserRound,
  Globe,
  X,
} from "lucide-react";
import { Trip, TripBanner } from "@/tracking/Trip";
import { liveTracking, type Tracking } from "@/tracking/api";
import { addressText } from "@/patient/gateway";
import { displayName } from "./model";
import { Calls } from "@/intro/Calls";
import { callsAPI, type CallGateway } from "@/intro/api";
import type { AuthUser } from "@/auth/context";
import {
  dayKey,
  findMatches,
  pending,
  type Appointment,
  type Section,
  type Schedule,
} from "./model";
import { message, type Gateway } from "./gateway";
import { Avatar, Modal, SearchBox, VisitList } from "./ui";
import { Directory, Profile } from "./Directory";
import { VisitDetails } from "./VisitDetails";
import Today from "./Today";
import { HolidayButton } from "./Holiday";
import Availability from "./Availability";
import { SetupReminder } from "./VisitSetup";
import "./workspace.css";

const navigation = [
  ["Dashboard", LayoutDashboard],
  ["Schedule", CalendarDays],
  ["Requests", ClipboardList],
  ["Visit tracking", Navigation],
  ["Intro calls", PhoneCall],
  ["Patients", Users],
  ["Session notes", FileText],
  ["Availability", CalendarClock],
  ["Profile", UserRound],
] as const;
function SearchDialog({
  visits,
  open,
  close,
}: {
  visits: Appointment[];
  open: (v: Appointment) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  return (
    <Modal title="Find an appointment" wide onClose={close}>
      <SearchBox
        query={query}
        setQuery={setQuery}
        placeholder="Search patients, services or status"
      />
      <VisitList
        visits={findMatches(visits, query).reverse()}
        open={open}
        dates
        empty="No matching appointments."
      />
    </Modal>
  );
}

export function Workspace({
  user,
  gateway,
  onExit,
  demo = false,
  calls = callsAPI,
  tracking = liveTracking,
}: {
  user: AuthUser;
  gateway: Gateway;
  onExit: () => void;
  demo?: boolean;
  calls?: CallGateway;
  tracking?: Tracking;
}) {
  const [params, setParams] = useSearchParams();
  const section =
    navigation.find(
      ([name]) => name.toLowerCase().replace(" ", "-") === params.get("view"),
    )?.[0] ?? "Dashboard";
  const [data, setData] = useState<Schedule>({ visits: [], errors: [] });
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState(() => dayKey());
  const [date, select] = useState(today);
  const [compact, setCompact] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState(false);
  const [detail, setDetail] = useState<Appointment | null>(null);
  const [exiting, setExiting] = useState(false);
  const counter = useRef(0);
  const load = useCallback(
    async (silent = false) => {
      const id = ++counter.current;
      if (!silent) setLoading(true);
      try {
        const response = await gateway.schedule();
        if (id !== counter.current) return;
        setData(response);
        setDetail((old) =>
          old ? (response.visits.find((v) => v.id === old.id) ?? null) : null,
        );
      } catch (e) {
        if (!silent && id === counter.current)
          setData({ visits: [], errors: [message(e)] });
      } finally {
        if (id === counter.current) setLoading(false);
      }
    },
    [gateway],
  );
  const invalidate = useCallback(() => {
    counter.current++;
  }, []);
  useEffect(() => {
    void load();
    return () => {
      invalidate();
    };
  }, [load, invalidate]);
  useEffect(() => {
    if (
      demo ||
      detail ||
      loading ||
      !["Dashboard", "Schedule", "Requests", "Visit tracking"].includes(section)
    )
      return;
    const interval = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, 10000);
    return () => window.clearInterval(interval);
  }, [demo, detail, loading, section, load]);
  useEffect(() => {
    const timer = setInterval(() => {
      const now = dayKey();
      setToday(now);
      select((d) => (d === today ? now : d));
    }, 60000);
    return () => clearInterval(timer);
  }, [today]);
  useEffect(() => {
    document.title =
      "Vedapi | " + (section === "Visit tracking" ? "Visit updates" : section);
    setMobile(false);
    setSearch(false);
    window.scrollTo(0, 0);
  }, [section]);
  const requests = data.visits.filter(pending).length;
  const navigate = (s: Section) => {
    setMobile(false);
    if (s === "Dashboard") select(today);
    setParams(
      s === "Dashboard" ? {} : { view: s.toLowerCase().replace(" ", "-") },
    );
  };
  const open = (v: Appointment) => {
    setSearch(false);
    setDetail(v);
  };
  const travelling = data.visits.filter((v) => v.status === "ON_THE_WAY");
  const tripId = params.get("trip");
  const trip = tripId ? travelling.find((v) => v.id === tripId) : travelling[0];
  const track = (v: Appointment) => {
    setDetail(null);
    setMobile(false);
    setParams({ view: "visit-tracking", trip: v.id });
  };
  const exit = () => (demo ? onExit() : setExiting(true));
  const side = (
    <>
      <div className="ws-side-brand">
        <button
          className="ws-brand"
          onClick={() => navigate("Dashboard")}
          aria-label="Vedapi dashboard"
        >
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>Vedapi</span>
        </button>
        {mobile && (
          <button
            className="ws-icon"
            aria-label="Close menu"
            onClick={() => setMobile(false)}
          >
            <X />
          </button>
        )}
      </div>
      <nav aria-label="Workspace">
        {navigation
          .filter(
            ([s]) =>
              s !== "Visit tracking" || trip || section === "Visit tracking",
          )
          .map(([s, Icon]) => (
            <button
              key={s}
              onClick={() => navigate(s)}
              title={s === "Visit tracking" ? "Visit updates" : s}
              aria-label={s === "Visit tracking" ? "Visit updates" : s}
              aria-current={section === s ? "page" : undefined}
            >
              <Icon />
              <span>{s === "Visit tracking" ? "Visit updates" : s}</span>
              {s === "Requests" && requests > 0 && (
                <b aria-label={requests + " pending requests"}>{requests}</b>
              )}
            </button>
          ))}
      </nav>
      <div className="ws-side-bottom">
        {!demo && (
          <Link to="/" title="Public website" aria-label="Public website">
            <Globe />
            <span>Public website</span>
          </Link>
        )}
        <button
          onClick={exit}
          title={demo ? "Switch role" : "Sign out"}
          aria-label={demo ? "Switch role" : "Sign out"}
        >
          {demo ? <ArrowLeftRight /> : <LogOut />}
          <span>{demo ? "Switch role" : "Sign out"}</span>
        </button>
        <button
          className="ws-account"
          onClick={() => navigate("Profile")}
          title="My profile"
          aria-label="My profile"
        >
          <Avatar name={user.name} />
          <span>
            <strong>{user.name}</strong>
            <small>Physiotherapist</small>
          </span>
        </button>
      </div>
    </>
  );
  return (
    <div className={"ws" + (compact ? " ws-compact" : "")}>
      <aside className="ws-sidebar">{side}</aside>
      {mobile && (
        <Modal title="Navigation" onClose={() => setMobile(false)}>
          <aside className="ws-mobile-nav">{side}</aside>
        </Modal>
      )}
      <div className="ws-main">
        <header className="ws-bar">
          <button
            className="ws-icon ws-menu"
            aria-label="Open menu"
            onClick={() => setMobile(true)}
          >
            <Menu />
          </button>
          <button
            className="ws-icon ws-collapse"
            aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCompact(!compact)}
          >
            <PanelLeft />
          </button>
          <strong className="ws-current">{section}</strong>
          {demo && <span className="ws-demo">Demo data</span>}
          <div className="ws-bar-actions">
            <button
              className="ws-find"
              onClick={() => setSearch(true)}
              aria-label="Find an appointment"
            >
              <Search />
              <span>Search patients or visits</span>
            </button>
            <button
              className="ws-icon"
              aria-label="Refresh schedule"
              title="Refresh schedule"
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw className={loading ? "ws-spin" : ""} />
            </button>
            <button
              className="ws-profile-link"
              aria-label="Open profile"
              onClick={() => navigate("Profile")}
            >
              <Avatar name={user.name} />
            </button>
          </div>
        </header>
        <main className="ws-content">
          {data.errors.length > 0 && (
            <div className="ws-alert" role="alert">
              {data.errors.map((error) => (
                <p key={error}>{error}</p>
              ))}
              <button
                className="ws-link"
                disabled={loading}
                onClick={() => void load()}
              >
                Try again
              </button>
            </div>
          )}
          {section === "Dashboard" && !demo && (
            <>
              <HolidayButton today={today} visits={data.visits} refresh={() => void load(true)} />
              <SetupReminder gateway={gateway} open={() => navigate("Availability")} />
            </>
          )}
          {section === "Dashboard" && trip && (
            <TripBanner
              name={displayName(trip.patient)}
              start={trip.start}
              open={() => track(trip)}
              therapist
            />
          )}
          {section === "Visit tracking" ? (
            trip ? (
              <Trip
                key={trip.id}
                tracking={tracking}
                therapist
                trip={{
                  id: trip.id,
                  name: displayName(trip.patient),
                  service: trip.service,
                  start: trip.start,
                  address: trip.address
                    ? addressText(trip.address)
                    : "Home visit",
                }}
                refresh={load}
                back={() => navigate("Schedule")}
                startSession={async () => {
                  await gateway.transition(trip, {
                    slug: "start",
                    label: "Start session",
                  });
                  await load();
                  navigate("Schedule");
                }}
              />
            ) : (
              <div className="ws-empty">
                No home visit is currently on the way.
              </div>
            )
          ) : section === "Intro calls" ? (
            <Calls gateway={calls} demo={demo} />
          ) : section === "Availability" ? (
            <Availability gateway={gateway} demo={demo} />
          ) : section === "Profile" ? (
            <Profile user={user} signOut={exit} demo={demo} />
          ) : loading && !data.visits.length ? (
            <div className="ws-empty" role="status">
              Loading appointments…
            </div>
          ) : data.errors.length >= 3 && !data.visits.length ? (
            <div className="ws-empty">Your schedule is unavailable.</div>
          ) : section === "Dashboard" || section === "Schedule" ? (
            <Today
              key={section}
              name={user.name}
              today={today}
              date={date}
              visits={data.visits}
              overview={section === "Dashboard"}
              incomplete={data.errors.length > 0}
              select={select}
              open={open}
              schedule={() => navigate("Schedule")}
              requests={() => navigate("Requests")}
            />
          ) : (
            <Directory
              key={section}
              section={section}
              visits={data.visits}
              open={open}
            />
          )}
        </main>
      </div>
      {search && (
        <SearchDialog
          visits={data.visits}
          open={open}
          close={() => setSearch(false)}
        />
      )}
      {detail && (
        <VisitDetails
          key={detail.id}
          gateway={gateway}
          visit={detail}
          track={() => track(detail)}
          close={() => setDetail(null)}
          refresh={load}
          showNotes={section === "Session notes"}
        />
      )}
      {exiting && (
        <Modal title="Sign out of Vedapi?" onClose={() => setExiting(false)}>
          <div className="ws-actions">
            <button className="ws-button" onClick={onExit}>
              Sign out
            </button>
            <button className="ws-secondary" onClick={() => setExiting(false)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
