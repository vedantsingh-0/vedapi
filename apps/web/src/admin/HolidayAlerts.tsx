import { useEffect, useState } from "react";
import { CalendarOff } from "lucide-react";
import { api } from "@/api/client";
import { errorMessage, startInstant } from "@/visits/api";
import {
  time,
  dateLabel,
  visitName,
  type Provider,
  type Service,
} from "./schedule";
import "./holiday.css";

type Visit = {
  id: string;
  scheduledStart: string;
  service: string;
  patient: string;
  visitType: Service["visitType"];
  canReplace: boolean;
};
type Day = {
  id: string;
  provider: Provider;
  date: string;
  calls: number;
  visits: Visit[];
};
type Selection = { path: string; providers: Provider[]; selected: string };
const path = "/api/admin/holidays";

export function HolidayAlerts({
  revision,
  refresh,
}: {
  revision: number;
  refresh: () => void;
}) {
  const [days, setDays] = useState<Day[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true,
      reading = false;
    async function read() {
      if (document.hidden || reading || busy) return;
      reading = true;
      try {
        const { holidays } = await api.get<{ holidays: Day[] }>(path);
        if (active) {
          setDays(holidays);
          setError("");
        }
      } catch (e) {
        if (active) setError(errorMessage(e));
      } finally {
        reading = false;
      }
    }
    void read();
    const timer = window.setInterval(() => void read(), 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [revision, busy]);
  async function choose(day: Day, visit: Visit) {
    setBusy(true);
    setNotice("");
    setSelection(undefined);
    const url = path + "/" + day.id + "/visits/" + visit.id;
    try {
      const { providers } = await api.get<{ providers: Provider[] }>(url);
      setSelection({ path: url, providers, selected: "" });
    } catch (e) {
      setNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function assign(sel: Selection) {
    if (!sel.selected || busy) return;
    setBusy(true);
    try {
      await api.post(sel.path, { providerId: sel.selected });
      setNotice(
        "Reassigned to " +
          sel.providers.find((p) => p.id === sel.selected)?.displayName +
          ". Awaiting acceptance.",
      );
      setSelection(undefined);
      refresh();
    } catch (e) {
      setNotice(errorMessage(e));
      setSelection(undefined);
    } finally {
      setBusy(false);
    }
  }
  if (error)
    return (
      <p role="alert" className="admin-error">
        Could not check holidays. {error}
      </p>
    );
  if (!days.length && !notice) return null;
  const count = days.reduce((n, d) => n + d.visits.length, 0);
  return (
    <section className="ad-holidays" aria-label="Holiday alerts">
      {days.length > 0 && (
        <button
          aria-expanded={open}
          className="ad-holiday-toggle"
          onClick={() => setOpen(!open)}
        >
          <CalendarOff size={19} />
          <span>
            Holiday alerts: {days.length} {days.length === 1 ? "day" : "days"} ·{" "}
            {count} affected {count === 1 ? "visit" : "visits"}
          </span>
          <strong>{open ? "Hide" : "Review"}</strong>
        </button>
      )}
      {notice && (
        <p role="status">
          {notice}{" "}
          <button className="admin-link" onClick={() => setNotice("")}>
            Dismiss
          </button>
        </p>
      )}
      {open &&
        days.map((day) => (
          <article key={day.id}>
            <h3>
              {day.provider.displayName} ·{" "}
              {dateLabel(startInstant(day.date, "12:00"))}
            </h3>
            {day.calls > 0 && (
              <p>
                {day.calls} intro{" "}
                {day.calls === 1 ? "call needs" : "calls need"} follow-up.{" "}
                <a href="/receptionist">Open callback queue</a>
              </p>
            )}
            {!day.visits.length && <p>No visits need reassignment.</p>}
            {day.visits.map((v) => {
              const sel =
                selection?.path === path + "/" + day.id + "/visits/" + v.id
                  ? selection
                  : undefined;
              return (
                <div key={v.id} className="ad-holiday-visit">
                  <div>
                    <strong>
                      {v.patient} · {time(v.scheduledStart)} IST
                    </strong>
                    <small>
                      {v.service} · {visitName(v.visitType)}
                    </small>
                  </div>
                  {!v.canReplace ? (
                    <span>Contact patient to reschedule</span>
                  ) : !sel ? (
                    <button
                      className="admin-link"
                      disabled={busy}
                      onClick={() => void choose(day, v)}
                    >
                      Find replacement
                    </button>
                  ) : !sel.providers.length ? (
                    <div className="ad-holiday-options">
                      <span>
                        No match at this time. Contact the patient to
                        reschedule.
                      </span>
                      <button
                        className="admin-link"
                        disabled={busy}
                        onClick={() => void choose(day, v)}
                      >
                        Check again
                      </button>
                    </div>
                  ) : (
                    <div className="ad-holiday-options">
                      <select
                        aria-label={"Replacement for " + v.patient}
                        disabled={busy}
                        value={sel.selected}
                        onChange={(e) =>
                          setSelection({ ...sel, selected: e.target.value })
                        }
                      >
                        <option value="">Choose physiotherapist</option>
                        {sel.providers.map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.displayName}
                          </option>
                        ))}
                      </select>
                      <button
                        className="ad-holiday-assign"
                        disabled={busy || !sel.selected}
                        onClick={() => void assign(sel)}
                      >
                        {busy ? "Assigning…" : "Reassign"}
                      </button>
                      <button
                        className="admin-link"
                        disabled={busy}
                        onClick={() => setSelection(undefined)}
                      >
                        Cancel
                      </button>
                      <small>
                        Same time. The new physiotherapist must accept.
                      </small>
                    </div>
                  )}
                </div>
              );
            })}
          </article>
        ))}
    </section>
  );
}
