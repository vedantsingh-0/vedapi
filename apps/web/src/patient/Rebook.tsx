import { useEffect, useRef, useState } from "react";
import { CalendarDays, Clock3, MapPin } from "lucide-react";
import { ApiError } from "@/api/client";
import { callTime, clinicPrice, visitPrice } from "@/intro/api";
import {
  clinicText,
  errorMessage,
  indiaDate,
  startInstant,
  type Visit,
} from "@/visits/api";
import { Modal } from "@/workspace/ui";
import { formatDay, time } from "@/workspace/model";
import { addressText, type PatientGateway } from "./gateway";
import { buildPlan, previousSlot, type Opening, type Slot } from "./rebook";

export function Rebook({
  visit,
  gateway,
  close,
  booked,
  newVisit,
}: {
  visit: Visit;
  gateway: PatientGateway;
  close: () => void;
  booked: (count: number) => void;
  newVisit: () => void;
}) {
  const b = visit.booking;
  const clinic = visit.type === "Clinic";
  const [first, setFirst] = useState(() => previousSlot(b.scheduledStart));
  const [count, setCount] = useState(1);
  const [interval, setIntervalDays] = useState<1 | 2>(1);
  const [slots, setSlots] = useState(() => [first]);
  const [availability, setAvailability] = useState<Opening[]>();
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(0);
  const key = useRef("");
  const missing = !clinic && !b.patientAddress;
  const ready =
    !checking &&
    !error &&
    !!slots.length &&
    availability?.length === slots.length &&
    availability.every((s) => s.available);
  function change(
    next: Slot[],
    preferred = first,
    total = count,
    gap = interval,
  ) {
    key.current = "";
    setFirst(preferred);
    setCount(total);
    setIntervalDays(gap);
    setAvailability(undefined);
    setError("");
    setChecking(true);
    setSlots(next);
  }
  function reset(preferred: Slot, total = count, gap = interval) {
    change(buildPlan(preferred, total, gap), preferred, total, gap);
  }
  useEffect(() => {
    let active = true;
    if (missing || !slots.length) {
      setChecking(false);
      return;
    }
    if (
      Date.parse(startInstant(slots[0].date, slots[0].startTime)) <= Date.now()
    ) {
      setChecking(false);
      setError("Choose a future start time in India.");
      return;
    }
    setChecking(true);
    setError("");
    const timer = window.setTimeout(() => {
      gateway
        .previewRebook(visit.bookingId, slots)
        .then(({ availability }) => {
          if (active) setAvailability(availability);
        })
        .catch((e) => {
          if (active) setError(errorMessage(e));
        })
        .finally(() => {
          if (active) setChecking(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [gateway, visit.bookingId, slots, retry, missing]);

  async function submit() {
    if (!ready || sending) return;
    setSending(true);
    try {
      key.current ||= crypto.randomUUID();
      const result = await gateway.requestRebook(
        visit.bookingId,
        slots,
        key.current,
      );
      booked(result.bookingIds.length);
    } catch (e) {
      if (e instanceof ApiError && e.code === "SLOTS_UNAVAILABLE") {
        setAvailability(undefined);
        setRetry((n) => n + 1);
      } else {
        setError(errorMessage(e) + " Check Appointments before retrying.");
      }
      setSending(false);
    }
  }
  return (
    <Modal
      title="Rebook"
      onClose={() => {
        if (!sending) close();
      }}
    >
      <div className="pt-repeat">
        <div className="pt-repeat-summary">
          <strong>{b.physiotherapist.displayName}</strong>
          <span>
            {b.service.name} · {b.durationMinutes} min ·{" "}
            {clinic ? "Clinic" : "Home visit"}
          </span>
          <span>
            <MapPin />
            {clinic
              ? clinicText(b.clinic)
              : b.patientAddress
                ? addressText(b.patientAddress)
                : "Address unavailable"}
          </span>
          <span>
            <Clock3 />
            Previous time: {time(b.scheduledStart)} IST
          </span>
        </div>
        {missing ? (
          <p>
            This address is no longer saved. Choose an address for a new
            booking.
          </p>
        ) : (
          <fieldset disabled={sending}>
            <div className="pt-repeat-fields">
              <label>
                First visit
                <input
                  type="date"
                  min={indiaDate()}
                  value={first.date}
                  onChange={(e) => reset({ ...first, date: e.target.value })}
                />
              </label>
              <label>
                {count === 1 ? "Time (IST)" : "Time for all (IST)"}
                <input
                  type="time"
                  value={first.startTime}
                  onChange={(e) =>
                    reset({ ...first, startTime: e.target.value })
                  }
                />
              </label>
            </div>
            <div className="pt-repeat-fields">
              <label>
                Visits
                <select
                  value={count}
                  onChange={(e) => reset(first, Number(e.target.value))}
                >
                  {Array.from({ length: 20 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              {count > 1 && (
                <label>
                  Repeat
                  <select
                    value={interval}
                    onChange={(e) =>
                      reset(first, count, e.target.value === "1" ? 1 : 2)
                    }
                  >
                    <option value="1">Daily</option>
                    <option value="2">Alternate days</option>
                  </select>
                </label>
              )}
            </div>
            {checking && <p role="status">Checking availability…</p>}
            {error && (
              <p role="alert" className="ws-alert">
                {error}
              </p>
            )}
            {!slots.length && <p>Choose the first date and time.</p>}
            {availability && !error && (
              <div className="pt-repeat-list">
                {slots.map((slot, i) => {
                  const opening = availability[i];
                  const date = formatDay(slot.date, {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                  });
                  return (
                    <label
                      key={slot.date}
                      className={opening.available ? "" : "pt-repeat-busy"}
                    >
                      <span>
                        <CalendarDays />
                        {date}
                      </span>
                      <select
                        aria-label={"Time on " + date}
                        value={slot.startTime}
                        disabled={!opening.availableTimes.length}
                        onChange={(e) => {
                          key.current = "";
                          setChecking(true);
                          setSlots(
                            slots.map((s, n) =>
                              n === i ? { ...s, startTime: e.target.value } : s,
                            ),
                          );
                        }}
                      >
                        {!opening.available && (
                          <option disabled value={slot.startTime}>
                            {callTime(slot.startTime)} · Unavailable
                          </option>
                        )}
                        {opening.availableTimes.map((t) => (
                          <option value={t} key={t}>
                            {callTime(t)}
                          </option>
                        ))}
                      </select>
                      {!opening.available && (
                        <small>
                          {opening.availableTimes.length
                            ? "Choose another time for this visit."
                            : "No slots this day. Change the first date or frequency."}
                        </small>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
            <p className="ws-muted">
              {clinic ? clinicPrice : visitPrice}. Each visit needs physio
              approval.
            </p>
          </fieldset>
        )}
        <div className="ws-actions">
          {missing ? (
            <button className="ws-button" onClick={newVisit}>
              Book a new visit
            </button>
          ) : (
            <button
              className="ws-button"
              disabled={!ready || sending}
              onClick={() => void submit()}
            >
              {sending
                ? "Sending…"
                : count === 1
                  ? "Confirm request"
                  : "Confirm " + count + " requests"}
            </button>
          )}
          {error && (
            <button
              disabled={sending}
              className="ws-secondary"
              onClick={() => setRetry((n) => n + 1)}
            >
              Retry
            </button>
          )}
          <button disabled={sending} className="ws-secondary" onClick={close}>
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
