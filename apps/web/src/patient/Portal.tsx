import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  ChevronRight,
  FileText,
  Globe,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  PanelLeft,
  PhoneCall,
  Navigation,
  Gift,
  RefreshCw,
  Repeat2,
  ArrowLeftRight,
  UserRound,
  X,
} from "lucide-react";
import { Trip, TripBanner } from "@/tracking/Trip";
import { liveTracking, type Tracking } from "@/tracking/api";
import { addressText } from "./gateway";
import { Calls } from "@/intro/Calls";
import { callsAPI, type CallGateway } from "@/intro/api";
import type { AuthUser } from "@/auth/context";
import { errorMessage, type Visit } from "@/visits/api";
import { Avatar, Calendar, Modal } from "@/workspace/ui";
import { dayKey, formatDay, shortDate } from "@/workspace/model";
import BookingForm from "@/visits/BookingForm";
import { Addresses } from "./Addresses";
import { Rebook } from "./Rebook";
import { Detail, NextVisit, VisitRows, Visits } from "./Visits";
import { dateOf, divide, start, closed } from "./model";
import type { PatientGateway } from "./gateway";
import "@/workspace/workspace.css";
import "./patient.css";

const sections = [
  ["overview", "Dashboard", LayoutDashboard],
  ["book", "Book a visit", CalendarPlus],
  ["call", "Book a call", PhoneCall],
  ["appointments", "Appointments", CalendarDays],
  ["tracking", "Visit updates", Navigation],
  ["notes", "Session notes", FileText],
  ["addresses", "Addresses", MapPin],
  ["referrals", "Referrals", Gift],
  ["profile", "Profile", UserRound],
] as const;
type Page = (typeof sections)[number][0];
type Props = {
  user: AuthUser;
  gateway: PatientGateway;
  onExit: () => void;
  demo?: boolean;
  calls?: CallGateway;
  tracking?: Tracking;
};
export function Overview({
  visits,
  now,
  name,
  open,
  rebook,
  go,
}: {
  visits: Visit[];
  now: number;
  name: string;
  open: (v: Visit) => void;
  rebook: (v: Visit) => void;
  go: (page: Page, visit?: Visit) => void;
}) {
  const { completed } = divide(visits, now);
  const latest = completed[0];
  const affected = visits.filter(v=>v.holiday).length;
  const [selected, select] = useState("");
  const today = dayKey(now),
    date = selected || today;
  const trip = visits.find((v) => v.status === "ON_THE_WAY");
  const dayVisits = visits.filter((v) => dateOf(v) === date);
  return (
    <>
      <section className="pt-hero">
        <div className="pt-photo" aria-hidden="true" />
        <div className="pt-greeting">
          <p>{formatDay(today)}</p>
          <h1>Hello, {name.trim().split(/\s+/)[0]}</h1>
          <p>Clinic from ₹400 · Home from ₹600</p>
          <div className="pt-actions">
            <button className="ws-button" onClick={() => go("book")}>
              <CalendarPlus />
              Book a visit
            </button>
            {latest && (
              <button className="ws-secondary" onClick={() => rebook(latest)}>
                <Repeat2 />
                Rebook
              </button>
            )}
            <button className="ws-secondary" onClick={() => go("call")}>
              <PhoneCall />
              Book a call
            </button>
          </div>
        </div>
      </section>
      {trip && (
        <TripBanner
          name={trip.booking.physiotherapist.displayName}
          start={start(trip)}
          open={() => go("tracking", trip)}
        />
      )}
      {affected > 0 && <div className="ws-alert" role="status">
        <strong>Physiotherapist on holiday</strong>
        <p>{affected} affected {affected===1?"visit":"visits"}. Please wait for a replacement to be confirmed.</p>
        <button className="ws-link" onClick={()=>go("appointments")}>View appointments</button>
      </div>}
      <div className="pt-grid">
        <NextVisit
          visits={visits}
          now={now}
          open={open}
          book={() => go("book")}
        />
        <Calendar
          today={today}
          date={date}
          visits={visits
            .filter((v) => !closed(v) || v.status === "COMPLETED")
            .map((v) => ({ start: start(v) }))}
          select={select}
        />
        {selected && (
          <section className="ws-panel pt-day">
            <div className="ws-panel-head">
              <h2>
                {formatDay(date, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                })}
              </h2>
              <button className="ws-link" onClick={() => select("")}>
                Clear date
              </button>
            </div>
            <VisitRows
              visits={dayVisits}
              open={open}
              empty="No appointments on this date."
            />
          </section>
        )}
        <section className="ws-panel pt-history">
          <div className="ws-panel-head">
            <h2>Recent sessions</h2>
            <button className="ws-link" onClick={() => go("notes")}>
              Session notes <ArrowRight />
            </button>
          </div>
          <VisitRows
            visits={completed.slice(0, 3)}
            rebook={rebook}
            open={open}
            empty="Your completed visits and session notes will appear here."
          />
        </section>
        <section className="ws-panel pt-summary">
          <div className="ws-panel-head">
            <h2>Visit summary</h2>
          </div>
          <div className="pt-summary-body">
            <div className="pt-count">
              <strong>{completed.length}</strong>
              <span>
                Completed {completed.length === 1 ? "session" : "sessions"}
              </span>
            </div>
            {completed.length > 0 && (
              <p className="ws-muted">
                Last visit · {shortDate(start(completed[0]))}
              </p>
            )}
            <button className="ws-link" onClick={() => go("appointments")}>
              All appointments <ArrowRight />
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
export function PatientPortal({
  user,
  gateway,
  onExit,
  demo = false,
  calls = callsAPI,
  tracking = liveTracking,
}: Props) {
  const [params, setParams] = useSearchParams();
  const [page, label] =
    sections.find(([value]) => value === params.get("view")) ?? sections[0];
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [mobile, setMobile] = useState(false);
  const [compact, setCompact] = useState(false);
  const [selected, setSelected] = useState("");
  const [repeat, setRepeat] = useState<Visit | null>(null);
  const [detailPage, setDetailPage] = useState<Page>("overview");
  const [confirm, setConfirm] = useState<"cancel" | "exit" | null>(null);
  const [saving, setSaving] = useState(false);
  const [previous, setPrevious] = useState<{
    serviceId: string;
    addressId?: string;
    clinic?: boolean;
  }>();
  const version = useRef(0);
  const detail =
    page !== detailPage
      ? undefined
      : visits?.find((v) => v.bookingId === selected);
  const load = useCallback(
    async (silent = false) => {
      const id = ++version.current;
      if (!silent) setBusy(true);
      setError("");
      try {
        const rows = await gateway.appointments();
        if (version.current === id) {
          setVisits(rows);
          setNow(Date.now());
        }
      } catch (e) {
        if (version.current === id) setError(errorMessage(e));
      } finally {
        if (version.current === id) setBusy(false);
      }
    },
    [gateway],
  );
  const invalidate = useCallback(() => {
    version.current++;
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      invalidate();
      window.clearInterval(timer);
    };
  }, [load, invalidate]);
  useEffect(() => {
    if (
      demo ||
      !["overview", "appointments", "tracking"].includes(page) ||
      saving
    )
      return;
    const interval = window.setInterval(() => {
      if (!document.hidden && !busy) void load(true);
    }, 10000);
    return () => window.clearInterval(interval);
  }, [demo, page, busy, saving, load]);
  useEffect(() => {
    document.title = "Vedapi | " + label;
    setMobile(false);
    setConfirm(null);
    window.scrollTo(0, 0);
  }, [label]);
  function go(target: Page, v?: Visit) {
    setMobile(false);
    setMessage("");
    setSelected("");
    setConfirm(null);
    setPrevious(
      v
        ? {
            serviceId: v.booking.service.id,
            addressId: v.booking.patientAddress?.id,
            clinic: v.type === "Clinic",
          }
        : undefined,
    );
    setParams(
      target === "overview"
        ? {}
        : {
            view: target,
            ...(target === "tracking" && v ? { trip: v.bookingId } : {}),
          },
    );
  }
  const rebook = (v: Visit) => {
    setSelected("");
    setMessage("");
    setRepeat(v);
  };
  const open = (v: Visit) => {
    setDetailPage(page);
    setSelected(v.bookingId);
    setMessage("");
  };
  const exit = () => (demo ? onExit() : setConfirm("exit"));
  async function cancel() {
    if (!detail || saving) return;
    setError("");
    setSaving(true);
    try {
      await gateway.cancelVisit(detail.bookingId, detail.type === "Clinic");
      setConfirm(null);
      setSelected("");
      setMessage("Your appointment has been cancelled.");
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  const travelling = visits?.filter((v) => v.status === "ON_THE_WAY");
  const tripId = params.get("trip");
  const trip = tripId
    ? travelling?.find((v) => v.bookingId === tripId)
    : travelling?.[0];
  const track = (v: Visit) => go("tracking", v);
  const sidebar = (
    <>
      <div className="ws-side-brand">
        <button
          className="ws-brand"
          aria-label="Vedapi dashboard"
          onClick={() => go("overview")}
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
      <nav aria-label="Patient dashboard">
        {sections
          .filter(
            ([key]) =>
              key !== "tracking" || travelling?.length || page === "tracking",
          )
          .map(([key, name, Icon]) => (
            <button
              key={key}
              title={name}
              aria-label={name}
              aria-current={key === page ? "page" : undefined}
              onClick={() => go(key)}
            >
              <Icon />
              <span>{name}</span>
            </button>
          ))}
      </nav>
      <div className="ws-side-bottom">
        {!demo && (
          <Link to="/" aria-label="Public website">
            <Globe />
            <span>Public website</span>
          </Link>
        )}
        <button onClick={exit} aria-label={demo ? "Switch role" : "Sign out"}>
          {demo ? <ArrowLeftRight /> : <LogOut />}
          <span>{demo ? "Switch role" : "Sign out"}</span>
        </button>
        <button
          className="ws-account"
          aria-label="My profile"
          onClick={() => go("profile")}
        >
          <Avatar name={user.name} />
          <span>
            <strong>{user.name}</strong>
            <small>Patient</small>
          </span>
        </button>
      </div>
    </>
  );

  const patientId = user.patient!.id;
  return (
    <div className={"ws pt" + (compact ? " ws-compact" : "")}>
      <aside className="ws-sidebar">{sidebar}</aside>
      {mobile && (
        <Modal title="Navigation" onClose={() => setMobile(false)}>
          <aside className="ws-mobile-nav">{sidebar}</aside>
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
          <strong className="ws-current">{label}</strong>
          {demo && <span className="ws-demo">Demo data</span>}
          <div className="ws-bar-actions">
            {page !== "book" && (
              <button
                className="ws-link pt-bar-book"
                onClick={() => go("book")}
              >
                <CalendarPlus />
                Book a visit
              </button>
            )}
            <button
              className="ws-icon"
              aria-label="Refresh appointments"
              title="Refresh appointments"
              disabled={busy}
              onClick={() => void load()}
            >
              <RefreshCw className={busy ? "ws-spin" : ""} />
            </button>
            <button
              className="ws-profile-link"
              aria-label="Open profile"
              onClick={() => go("profile")}
            >
              <Avatar name={user.name} />
            </button>
          </div>
        </header>
        <main className="ws-content">
          {message && (
            <div className="pt-success" role="status">
              <span>{message}</span>
              <button
                className="ws-icon"
                aria-label="Dismiss message"
                onClick={() => setMessage("")}
              >
                <X />
              </button>
            </div>
          )}
          {error && confirm !== "cancel" && (
            <div className="ws-alert" role="alert">
              <p>{error}</p>
              <button className="ws-link" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {page === "call" || page === "referrals" ? (
            <Calls
              key={page}
              gateway={calls}
              catalog={gateway.services}
              demo={demo}
              referral={page === "referrals"}
              book={() => go("book")}
            />
          ) : page === "profile" ? (
            <>
              <h1>My profile</h1>
              <section className="ws-panel pt-account">
                <div className="pt-inline">
                  <Avatar name={user.name} />
                  <div>
                    <h2>{user.name}</h2>
                    <small>Patient</small>
                  </div>
                </div>
                <dl>
                  <dt>{user.phone ? "Mobile number" : "Email address"}</dt>
                  <dd>{user.phone ?? user.email}</dd>
                </dl>
                <button className="ws-link" onClick={() => go("addresses")}>
                  <MapPin />
                  Manage addresses <ChevronRight />
                </button>
                <button className="ws-link" onClick={() => go("referrals")}>
                  <Gift />
                  Refer a friend <ChevronRight />
                </button>
                <button className="ws-secondary" onClick={exit}>
                  {demo ? "Switch role" : "Sign out"}
                </button>
              </section>
            </>
          ) : page === "book" ? (
            <>
              <div className="pt-title">
                <h1>Book a visit</h1>
                <p className="ws-muted">
                  Choose where you’d like to receive care.
                </p>
              </div>
              <div className="pt-book">
                <section className="ws-panel vedapi pt-form">
                  <BookingForm
                    demo={demo}
                    gateway={gateway}
                    patientId={patientId}
                    lockedAddressIds={(visits ?? []).flatMap((visit) =>
                      !closed(visit) && visit.booking.patientAddress
                        ? [visit.booking.patientAddress.id]
                        : [],
                    )}
                    previous={previous}
                    onBooked={(id) => {
                      go("appointments");
                      setDetailPage("appointments");
                      setSelected(id);
                      setMessage(
                        "Request sent. Your physiotherapist still needs to confirm the visit.",
                      );
                      void load();
                    }}
                  />
                </section>
                <aside className="ws-panel pt-book-info">
                  <div className="pt-book-photo" />
                  <div>
                    <h2>What happens next?</h2>
                    <p>
                      <button className="ws-link" onClick={() => go("call")}>
                        Book a free demo call
                      </button>{" "}
                      to discuss your needs and agree on a price before
                      treatment.
                    </p>
                    <p>
                      Check{" "}
                      <button
                        className="ws-link"
                        onClick={() => go("appointments")}
                      >
                        Appointments
                      </button>{" "}
                      for confirmation. No payment is collected here.
                    </p>
                  </div>
                </aside>
              </div>
            </>
          ) : visits === null ? (
            busy ? (
              <div className="ws-empty" role="status">
                Loading your appointments…
              </div>
            ) : null
          ) : page === "tracking" ? (
            trip ? (
              <Trip
                key={trip.bookingId}
                tracking={tracking}
                trip={{
                  id: trip.bookingId,
                  name: trip.booking.physiotherapist.displayName,
                  service: trip.booking.service.name,
                  start: start(trip),
                  address: trip.booking.patientAddress
                    ? addressText(trip.booking.patientAddress)
                    : "Home visit",
                }}
                refresh={load}
                back={() => go("appointments")}
              />
            ) : (
              <div className="ws-empty">
                <p>No home visit is currently on the way.</p>
                <button
                  className="ws-secondary"
                  onClick={() => go("appointments")}
                >
                  View appointments
                </button>
              </div>
            )
          ) : page === "addresses" ? (
            <Addresses
              demo={demo}
              gateway={gateway}
              patientId={patientId}
              visits={visits}
            />
          ) : page === "appointments" || page === "notes" ? (
            <Visits
              key={page}
              visits={visits}
              now={now}
              open={open}
              rebook={rebook}
              notes={page === "notes"}
              book={() => go("book")}
            />
          ) : (
            <Overview
              name={user.name}
              visits={visits}
              now={now}
              open={open}
              rebook={rebook}
              go={go}
            />
          )}
        </main>
      </div>
      {repeat && (
        <Rebook
          key={repeat.bookingId}
          visit={repeat}
          gateway={gateway}
          close={() => setRepeat(null)}
          newVisit={() => {
            setRepeat(null);
            go("book", repeat);
          }}
          booked={(count) => {
            setRepeat(null);
            go("appointments");
            setMessage(count === 1
              ? "Request sent. Waiting for your physiotherapist to accept."
              : count + " requests sent. Your physiotherapist needs to accept each visit.");
            void load();
          }}
        />
      )}
      {detail && !confirm && (
        <Detail
          key={detail.bookingId}
          visit={detail}
          track={() => track(detail)}
          gateway={gateway}
          close={() => setSelected("")}
          cancel={() => setConfirm("cancel")}
          book={() => rebook(detail)}
        />
      )}
      {confirm === "cancel" && detail && (
        <Modal
          title="Cancel this appointment?"
          onClose={() => {
            if (!saving) setConfirm(null);
          }}
        >
          <p>
            {detail.booking.service.name} with{" "}
            {detail.booking.physiotherapist.displayName} on{" "}
            {shortDate(start(detail))}.
          </p>
          <p>
            The appointment will be released. To choose another time, send a new
            request.
          </p>
          {error && (
            <p role="alert" className="ws-alert">
              {error}
            </p>
          )}
          <div className="ws-actions">
            <button
              className="ws-secondary"
              disabled={saving}
              onClick={() => setConfirm(null)}
            >
              Keep visit
            </button>
            <button
              className="ws-button pt-red"
              disabled={saving}
              onClick={() => void cancel()}
            >
              {saving ? "Cancelling…" : "Confirm cancellation"}
            </button>
          </div>
        </Modal>
      )}
      {confirm === "exit" && (
        <Modal title="Sign out of Vedapi?" onClose={() => setConfirm(null)}>
          <div className="ws-actions">
            <button className="ws-secondary" onClick={() => setConfirm(null)}>
              Stay signed in
            </button>
            <button className="ws-button" onClick={onExit}>
              Sign out
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
