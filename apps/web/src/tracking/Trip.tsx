import { ApiError } from "@/api/client";
import { isRunningLate, useRunningLate } from "@/visits/useRunningLate";
import { useEffect, useRef, useState } from "react";
import {
  Clock3,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { errorMessage, visitStatus, formatVisit } from "@/visits/api";
import { TripMap } from "./Map";
import { connectTrip, type Channel } from "./realtime";
import { distance, formatDistance, type Tracking, type TripState } from "./api";
import "./tracking.css";

export function TripBanner({
  name,
  start,
  open,
  therapist = false,
}: {
  name: string;
  start: string;
  open: () => void;
  therapist?: boolean;
}) {
  const late = useRunningLate("ON_THE_WAY", start, true);
  return (
    <section className="vt-banner">
      <span className="vt-icon">
        <Navigation />
      </span>
      <div>
        <strong>
          {late
            ? "Running late · " + name
            : therapist
              ? "Travel to " + name
              : name + " is on the way"}
        </strong>
        <p>
          {therapist
            ? "Start the session when you reach the patient."
            : formatVisit(start) + " IST"}
        </p>
      </div>
      <button className="ws-button" onClick={open}>
        Visit updates
      </button>
    </section>
  );
}
export type Journey = {
  id: string;
  name: string;
  address: string;
  start: string;
  service: string;
};
export function Trip({
  trip,
  tracking,
  therapist = false,
  back,
  refresh,
  startSession,
}: {
  trip: Journey;
  tracking: Tracking;
  therapist?: boolean;
  back: () => void;
  refresh: () => void;
  startSession?: () => Promise<void>;
}) {
  const [state, setState] = useState<TripState | null>(null);
  const [error, setError] = useState("");
  const [noMap, setNoMap] = useState(false);
  const [note, setNote] = useState("");
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const stop = useRef<(() => void) | null>(null);
  const { id } = trip;
  const demo = !!tracking.replay;
  const channel = useRef<Channel | null>(null);
  const terminate = useRef<(() => void) | null>(null);
  const [ready, setReady] = useState(false);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  useEffect(() => {
    let alive = true,
      timer: number;
    setReady(false);
    setNoMap(false);
    setState(null);
    function close() {
      window.clearTimeout(timer);
      stop.current?.();
      stop.current = null;
      channel.current?.close();
      channel.current = null;
      setReady(false);
      setSharing(false);
    }
    function fail() {
      if (!alive) return;
      alive = false;
      close();
      setState(null);
      setError(
        "Live updates are unavailable. Check your connection and try again.",
      );
    }
    async function read() {
      try {
        const data = await tracking.read(id);
        if (!alive) return;
        if (!data.active) {
          close();
          setState(data);
          setError("");
          if (data.status !== "ON_THE_WAY") refresh();
          return;
        }
        if (data.realtime) {
          if (data.realtime.sender !== therapist) throw new Error("Wrong role");
          if (channel.current) await channel.current.renew(data.realtime);
          else {
            // Let the first position render even if it arrives at join time.
            setState(data);
            const joined = await connectTrip(
              data.realtime,
              (point) => {
                if (alive) setState((s) => (s?.active ? { ...s, point } : s));
              },
              fail,
            );
            if (!alive) {
              joined.close();
              return;
            }
            channel.current = joined;
          }
          if (!alive) return;
          setState((s) => ({ ...data, point: s?.point ?? null }));
        } else {
          if (channel.current) throw new Error("Transport changed");
          setState(data);
        }
        setReady(true);
        setError("");
        timer = window.setTimeout(
          read,
          data.realtime ? 25000 : demo ? 1000 : 3000,
        );
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && e.code === "TRACKING_NOT_CONFIGURED") {
          close();
          setState(null);
          setNoMap(true);
          setError("");
          return;
        }
        fail();
        setError(errorMessage(e));
      }
    }
    terminate.current = () => {
      alive = false;
      close();
    };
    void read();
    return () => {
      terminate.current?.();
      terminate.current = null;
    };
  }, [id, tracking, refresh, retry, demo, therapist]);
  function toggle() {
    if (!ready || (state?.realtime && !channel.current)) return;
    setNote("");
    if (stop.current) {
      stop.current();
      stop.current = null;
      setSharing(false);
      return;
    }
    setSharing(true);
    let failed = false;
    const release = tracking.start(
      id,
      (reason) => {
        failed = true;
        setNote(reason);
        setSharing(false);
        stop.current = null;
      },
      channel.current ?? undefined,
    );
    if (!failed) stop.current = release;
  }
  async function finish() {
    if (!startSession || busy) return;
    setBusy(true);
    try {
      await startSession();
      setNoMap(false);
      terminate.current?.();
      setState({
        active: false,
        point: null,
        target: null,
        status: "IN_SESSION",
      });
    } catch (e) {
      setNote(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const sample = state?.sample,
    point =
      state?.point && clock - state.point.receivedAt < 45000
        ? state.point
        : null,
    target = state?.target;
  const elapsed = point
    ? Math.max(0, Math.floor((clock - point.receivedAt) / 1000))
    : 0;
  const late = isRunningLate(state?.status ?? "ON_THE_WAY", trip.start, clock);
  const heading = !state
    ? "Visit updates"
    : state.active
      ? therapist
        ? "On the way to " + trip.name
        : "Your physiotherapist is on the way"
      : visitStatus(state.status);
  return (
    <section className="vt-trip">
      <div className="vt-heading">
        <div>
          <h1>{heading}</h1>
          <p>
            {demo
              ? "Simulation only · No real location is shared"
              : noMap
                ? trip.service
                : therapist
                  ? "Share only while travelling to this patient."
                  : "Updates from your assigned physiotherapist"}
          </p>
        </div>
        <button className="ws-secondary" onClick={back}>
          View appointments
        </button>
      </div>
      {error && (
        <div className="ws-alert" role="alert">
          {error}{" "}
          <button className="ws-link" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      {late && !noMap && !error && (
        <strong className="ws-status s-LATE">Running late</strong>
      )}
      {noMap && (
        <div className="ws-panel vt-card">
          <h2>{trip.name}</h2>
          <p>
            <Clock3 />
            {formatVisit(trip.start)} IST
          </p>
          <p>
            <Navigation />
            {late ? "Running late · On the way" : "On the way"}
          </p>
          <p>Live location is unavailable for this visit.</p>
        </div>
      )}
      {!state && !error && !noMap && (
        <div className="ws-empty" role="status">
          Checking visit status…
        </div>
      )}
      {state && !state.active && (
        <div className="ws-panel vt-card">
          <h2>
            {state.status === "ON_THE_WAY"
              ? "Sharing window ended"
              : visitStatus(state.status)}
          </h2>
          <p>Location sharing is off for this appointment.</p>
        </div>
      )}
      {state?.active && (
        <div className="vt-layout">
          <div className="ws-panel vt-visual">
            <TripMap state={{ ...state, point }} />
            <div className="vt-stats">
              <div>
                <small>
                  {sample
                    ? "Sample arrival"
                    : target
                      ? "Straight-line distance"
                      : "Location"}
                </small>
                <strong>
                  {sample
                    ? sample.minutes + " min"
                    : point && target
                      ? formatDistance(distance(point, target))
                      : point
                        ? "Shared"
                        : "Not shared"}
                </strong>
              </div>
              <div>
                <small>
                  {sample
                    ? "Sample distance"
                    : point
                      ? "GPS accuracy"
                      : "Updates"}
                </small>
                <strong>
                  {sample
                    ? formatDistance(sample.remaining)
                    : point
                      ? "±" + Math.round(point.accuracy) + " m"
                      : "Waiting"}
                </strong>
              </div>
              <div>
                <small>Last update</small>
                <strong>
                  {point ? (elapsed < 2 ? "Just now" : elapsed + "s ago") : "—"}
                </strong>
              </div>
            </div>
          </div>
          <div className="ws-panel vt-card">
            <div className="vt-person">
              <span className="vt-icon">
                <UserRound />
              </span>
              <div>
                <h2>{trip.name}</h2>
                <p>{trip.service}</p>
              </div>
            </div>
            <p>
              <Clock3 />
              {formatVisit(trip.start)} IST
            </p>
            <p>
              <MapPin />
              {trip.address}
            </p>
            <hr />
            {therapist && !demo && (
              <>
                <p>
                  <ShieldCheck />
                  Only this patient can see your live position.{" "}
                  {state.realtime &&
                    "Vedapi saves a location checkpoint about every 20 seconds during sharing. Checkpoints are scheduled for deletion after 24 hours."}{" "}
                  Keep this screen open. Sharing stops when you leave or start
                  the session.
                </p>
                <button
                  className={sharing ? "ws-secondary" : "ws-button"}
                  disabled={!ready}
                  onClick={toggle}
                >
                  <LocateFixed />
                  {sharing ? "Stop sharing" : "Share my location"}
                </button>
              </>
            )}
            {demo && (
              <>
                <p>
                  <ShieldCheck />
                  This is a sample journey. The route and arrival time do not
                  use real GPS or traffic data.
                </p>
                <button
                  className="ws-secondary"
                  onClick={() => tracking.replay?.(id)}
                >
                  <RefreshCw />
                  Replay sample trip
                </button>
              </>
            )}
            {!therapist && !demo && (
              <p>
                <ShieldCheck />
                {point
                  ? "Only the latest position is shown."
                  : "Your physiotherapist has not shared a recent location. The visit can still go ahead."}
              </p>
            )}
          </div>
        </div>
      )}
      {therapist &&
        startSession &&
        (noMap || state?.status === "ON_THE_WAY") && (
          <button
            disabled={busy}
            className="ws-button"
            onClick={() => void finish()}
          >
            {busy ? "Updating…" : "Start session"}
          </button>
        )}
      {note && <p role="status">{note}</p>}
    </section>
  );
}
