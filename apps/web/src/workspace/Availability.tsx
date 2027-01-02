import { useEffect, useState, type FormEvent } from "react";
import { Plus, Trash2, ChevronDown, Clock3 } from "lucide-react";
import { message, type Gateway, type Hours } from "./gateway";
import { weekdayNames, time } from "./model";
import { VisitSetup } from "./VisitSetup";
import { Modal } from "./ui";

const format = (value: string) => time("2026-01-01T" + value + ":00+05:30");
export default function Availability({
  gateway,
  demo,
}: {
  gateway: Gateway;
  demo?: boolean;
}) {
  const [hours, setHours] = useState<Hours[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialog, show] = useState<Hours | "add" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [version, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    setLoading(true);
    gateway
      .hours()
      .then((list) => {
        if (active) setHours(list);
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [gateway, version]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dialog || busy) return;
    const data = new FormData(e.currentTarget);
    const dayOfWeek = String(data.get("day"));
    const startTime = String(data.get("start"));
    const endTime = String(data.get("end"));
    if (dialog === "add" && startTime >= endTime) {
      setProblem("End time must be after start time.");
      return;
    }
    setProblem("");
    setBusy(true);
    try {
      if (dialog === "add")
        await gateway.addHours({ dayOfWeek, startTime, endTime });
      else await gateway.removeHours(dialog.id);
      show(null);
      refresh((n) => n + 1);
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  }
  function open(value: Hours | "add") {
    setProblem("");
    show(value);
  }
  return (
    <div className="vs-stack">
      {!demo && <VisitSetup hasHours={hours.some((h) => h.isActive)} />}
      <section className="ws-panel ws-hours">
        <div className="ws-panel-head">
          <div>
            <h2>Weekly availability</h2>
            <p className="ws-muted">Recurring hours · India time (IST)</p>
          </div>
          <button
            disabled={loading || !!error}
            className="ws-button"
            onClick={() => open("add")}
          >
            <Plus />
            Add hours
          </button>
        </div>
        {loading ? (
          <div className="ws-empty" role="status">
            Loading hours…
          </div>
        ) : error ? (
          <div className="ws-empty" role="alert">
            {error}
            <button className="ws-link" onClick={() => refresh((n) => n + 1)}>
              Try again
            </button>
          </div>
        ) : (
          weekdayNames.map((d) => {
            const slots = hours
              .filter((h) => h.dayOfWeek === d.toUpperCase() && h.isActive)
              .sort((a, b) => a.startTime.localeCompare(b.startTime));
            return (
              <div className="ws-hour" key={d}>
                <h3>{d}</h3>
                <div>
                  {slots.length === 0 ? (
                    <p className="ws-muted">No hours set</p>
                  ) : (
                    slots.map((s) => (
                      <div className="ws-row" key={s.id}>
                        <span>
                          <Clock3 />
                          {format(s.startTime)} – {format(s.endTime)}
                        </span>
                        <button
                          className="ws-icon"
                          aria-label={"Remove " + d + " " + format(s.startTime)}
                          onClick={() => open(s)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })
        )}
        {dialog && (
          <Modal
            title={
              dialog === "add" ? "Add working hours" : "Remove working hours?"
            }
            onClose={() => {
              if (!busy) show(null);
            }}
          >
            <form className="ws-hour-form" onSubmit={submit}>
              {dialog === "add" ? (
                <>
                  <label>
                    Day of the week
                    <span className="ws-select">
                      <select name="day" required>
                        {weekdayNames.map((d) => (
                          <option key={d} value={d.toUpperCase()}>
                            {d}
                          </option>
                        ))}
                      </select>
                      <ChevronDown />
                    </span>
                  </label>
                  <div className="ws-row">
                    <label>
                      Start time
                      <input
                        type="time"
                        name="start"
                        required
                        defaultValue="09:00"
                      />
                    </label>
                    <label>
                      End time
                      <input
                        name="end"
                        type="time"
                        required
                        defaultValue="17:00"
                      />
                    </label>
                  </div>
                </>
              ) : (
                <p>
                  {dialog.dayOfWeek
                    .toLowerCase()
                    .replace(/^./, (c) => c.toUpperCase())}
                  , {format(dialog.startTime)} – {format(dialog.endTime)}
                </p>
              )}
              {problem && (
                <p role="alert" className="ws-alert">
                  {problem}
                </p>
              )}
              <div className="ws-actions">
                <button className="ws-button" disabled={busy}>
                  {busy
                    ? "Saving…"
                    : dialog === "add"
                      ? "Save hours"
                      : "Remove hours"}
                </button>
                <button
                  type="button"
                  className="ws-secondary"
                  disabled={busy}
                  onClick={() => show(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </Modal>
        )}
      </section>
    </div>
  );
}
