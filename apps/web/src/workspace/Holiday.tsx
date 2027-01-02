import { useEffect, useState } from "react";
import { CalendarOff } from "lucide-react";
import { api } from "@/api/client";
import { formatDay, dayKey, inactive, type Appointment } from "./model";
import { Modal } from "./ui";
import { message } from "./gateway";
import "./holiday.css";

type Holiday = { id: string; date: string };
type Result = Holiday & { visits: number; calls: number };
const path = "/api/availability/holidays";

export function HolidayButton({
  today,
  visits,
  refresh,
}: {
  today: string;
  visits: Appointment[];
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<Holiday[]>();
  const [date, setDate] = useState(today);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);
  const [undo, setUndo] = useState<string>();
  useEffect(() => {
    let active = true;
    api
      .get<{ holidays: Holiday[] }>(path)
      .then(({ holidays }) => {
        if (active) setDays(holidays);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [today, version]);
  const count = visits.filter(
    (v) => dayKey(v.start) === date && !inactive(v) && v.status !== "COMPLETED",
  ).length;
  const selected = days?.some((d) => d.date === date);
  async function save(remove?: Holiday) {
    if (pending) return;
    setPending(true);
    setNotice("");
    setError("");
    try {
      if (remove) {
        await api.del(path + "/" + remove.id);
        setDays((items) => items?.filter((d) => d.id !== remove.id));
        setUndo(undefined);
        setNotice(
          "Holiday removed. Any visits already reassigned stay with the new physiotherapist.",
        );
      } else {
        const result = await api.post<Result>(path, { date });
        setDays((items) =>
          [...(items ?? []).filter((d) => d.date !== date), result].sort(
            (a, b) => a.date.localeCompare(b.date),
          ),
        );
        setNotice(
          "Holiday saved. Admin can see " +
            result.visits +
            " affected visits and " +
            result.calls +
            " intro calls.",
        );
      }
      refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div className="ws-holiday-bar">
        <button
          className="ws-secondary"
          onClick={() => {
            setDate(today);
            setUndo(undefined);
            setOpen(true);
            setNotice("");
            setError("");
            setVersion((i) => i + 1);
          }}
        >
          <CalendarOff size={18} />
          Holiday
        </button>
        {days?.length ? (
          <span>
            {days[0].date === today
              ? "On holiday today"
              : "Next holiday: " + formatDay(days[0].date)}
          </span>
        ) : null}
      </div>
      {open && (
        <Modal
          title="Holiday"
          onClose={() => {
            if (!pending) setOpen(false);
          }}
        >
          <div className="ws-holiday-form">
            <label>
              Day off (IST)
              <input
                type="date"
                min={today}
                value={date}
                disabled={pending}
                onChange={(e) => {
                  setDate(e.target.value);
                  setNotice("");
                  setUndo(undefined);
                }}
              />
            </label>
            {selected ? (
              <p>Already marked as a holiday.</p>
            ) : (
              <p>
                New bookings will be blocked for the whole day. Admin can
                reassign existing visits. Patients will see that you’re away.
              </p>
            )}
            {!selected && count > 0 && (
              <p className="ws-alert">
                {count} scheduled {count === 1 ? "visit needs" : "visits need"}{" "}
                attention. Existing bookings won’t be cancelled.
              </p>
            )}
            {error && (
              <p role="alert" className="ws-alert">
                {error}
              </p>
            )}
            {notice && <p role="status">{notice}</p>}
            <button
              className="ws-button"
              disabled={!date || date < today || selected || pending || !days}
              onClick={() => void save()}
            >
              {pending ? "Saving…" : "Mark holiday"}
            </button>
            {days?.length ? (
              <section>
                <h3>Upcoming holidays</h3>
                {days.map((d) => (
                  <div className="ws-holiday-row" key={d.id}>
                    <span>{formatDay(d.date)}</span>
                    {undo === d.id ? (
                      <div className="ws-actions">
                        <button
                          className="ws-secondary"
                          disabled={pending}
                          onClick={() => void save(d)}
                        >
                          Confirm removal
                        </button>
                        <button
                          className="ws-link"
                          disabled={pending}
                          onClick={() => setUndo(undefined)}
                        >
                          Keep
                        </button>
                      </div>
                    ) : (
                      <button
                        className="ws-link"
                        disabled={pending}
                        onClick={() => setUndo(d.id)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </section>
            ) : null}
          </div>
        </Modal>
      )}
    </>
  );
}
