import { useEffect, useState } from "react";
import {
  CalendarDays,
  Clock3,
  MapPin,
  Phone,
  FilePenLine,
  Check,
  House,
  Hospital,
} from "lucide-react";
import { SessionNoteForm } from "@/components/SessionNoteForm";
import type { SessionNote } from "@/schedule/notes-api";
import {
  actions,
  displayName,
  shortDate,
  time,
  writable,
  type Appointment,
  type Action,
} from "./model";
import { clinicText } from "@/visits/api";
import { message, type Gateway } from "./gateway";
import { Avatar, Modal, VisitStatus } from "./ui";
import { usePastStart } from "@/visits/useRunningLate";
import { canReportMissedVisit } from "@/schedule/logic";

function Notes({
  gateway,
  visit,
  editing,
  edit,
  onDirty,
  lock,
  onSaved,
}: {
  gateway: Gateway;
  visit: Appointment;
  editing: boolean;
  edit: (value: boolean) => void;
  onSaved: () => void;
  onDirty: () => void;
  lock: (value: boolean) => void;
}) {
  const [notes, setNotes] = useState<SessionNote[]>([]);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    gateway
      .notes(visit.id)
      .then((data) => {
        if (active) setNotes(data);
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
  }, [gateway, visit.id, attempt]);
  return (
    <section className="ws-notes">
      <div className="ws-row">
        <h3>Session notes</h3>
        {writable(visit) && !loading && !error && !editing && (
          <button className="ws-link" onClick={() => edit(true)}>
            <FilePenLine />
            Add note
          </button>
        )}
      </div>
      {loading ? (
        <p role="status">Loading notes…</p>
      ) : error ? (
        <p role="alert">
          {error}{" "}
          <button className="ws-link" onClick={() => retry((x) => x + 1)}>
            Try again
          </button>
        </p>
      ) : editing ? (
        <SessionNoteForm
          onDirty={onDirty}
          onCancel={() => edit(false)}
          onSave={async (body) => {
            lock(true);
            try {
              const saved = await gateway.record(visit.id, body);
              setNotes((items) => [saved, ...items]);
              onSaved();
            } catch (e) {
              throw new Error(message(e));
            } finally {
              lock(false);
            }
          }}
        />
      ) : notes.length === 0 ? (
        <p className="ws-muted">
          No notes have been saved for this appointment.
        </p>
      ) : (
        notes.map((n) => (
          <article className="ws-note" key={n.id}>
            <h4>
              {shortDate(n.createdAt)} · {time(n.createdAt)}
            </h4>
            <dl>
              {(["subjective", "objective", "assessment", "plan"] as const).map(
                (k) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{n[k]}</dd>
                  </div>
                ),
              )}
            </dl>
          </article>
        ))
      )}
    </section>
  );
}

export function VisitDetails({
  visit,
  gateway,
  close,
  refresh,
  track,
  showNotes,
}: {
  visit: Appointment;
  gateway: Gateway;
  close: () => void;
  refresh: () => Promise<void>;
  track: () => void;
  showNotes: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [discard, setDiscard] = useState<"close" | "cancel" | null>(null);
  const [saved, setSaved] = useState(false);
  const a = visit.address;
  const name = displayName(visit.patient);
  const phone = visit.patient.phone;
  const pastStart = usePastStart(
    visit.start,
    !!visit.homeVisitId && canReportMissedVisit(visit.status, visit.bookingStatus),
  );
  function leave(where: "close" | "cancel") {
    if (busy) return;
    if (dirty) {
      setDiscard(where);
      return;
    }
    if (where === "close") close();
    else setEditing(false);
  }
  async function act(action: Action) {
    if (busy) return;
    if (!confirm && ["decline", "no-show", "complete"].includes(action.slug)) {
      setConfirm(action);
      return;
    }
    setConfirm(null);
    setError("");
    setBusy(true);
    try {
      await gateway.transition(visit, action);
      setSaved(true);
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={showNotes ? "Session notes" : "Appointment details"}
      onClose={() => leave("close")}
      wide={editing}
    >
      <div className="ws-row ws-patient-head">
        <Avatar name={name} />
        <div className="ws-person">
          <h3>{name}</h3>
          <p>{visit.service}</p>
        </div>
        <VisitStatus visit={visit} />
      </div>
      <div className="ws-details">
        <p>
          <CalendarDays />
          {shortDate(visit.start)}
        </p>
        <p>
          <Clock3 />
          {time(visit.start)} – {time(visit.end)} · {visit.minutes} min
        </p>
        <p>
          {visit.type === "Home" ? <House /> : <Hospital />}
          {visit.type === "Home" ? "Home visit" : "Clinic appointment"}
        </p>
        {visit.clinic && (
          <p>
            <MapPin />
            {clinicText(visit.clinic)}
          </p>
        )}
        {a && (
          <p>
            <MapPin />
            {[
              a.addressLine1,
              a.addressLine2,
              a.locality,
              a.city,
              a.state,
              a.postalCode,
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
        )}
        {phone && (
          <p>
            <Phone />
            <a href={"tel:" + phone.replace(/[^+\d]/g, "")}>{phone}</a>
          </p>
        )}
      </div>
      {visit.status === "ON_THE_WAY" && (
        <button className="ws-secondary" onClick={track}>
          Visit updates
        </button>
      )}
      {error && (
        <p className="ws-alert" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="ws-saved" role="status">
          <Check />
          Appointment updated
        </p>
      )}
      {!editing && !showNotes && (
        <div className="ws-actions">
          {confirm ? (
            <>
              <p>
                {confirm.slug === "no-show"
                  ? `Was ${name} unavailable for this visit? Confirming marks it as a no-show, releases the slot and stops location sharing.`
                  : `Confirm ${confirm.label.toLowerCase()} for ${name}?`}
              </p>
              <button className="ws-button" onClick={() => void act(confirm)}>
                {confirm.slug === "no-show" ? "Confirm no-show" : "Confirm"}
              </button>
              <button className="ws-secondary" onClick={() => setConfirm(null)}>
                Cancel
              </button>
            </>
          ) : (
            actions(visit, pastStart).map((action) => (
              <button
                key={action.slug}
                disabled={busy}
                onClick={() => void act(action)}
                className={
                  ["decline", "no-show", "on-the-way"].includes(action.slug)
                    ? "ws-secondary"
                    : "ws-button"
                }
              >
                {busy ? "Updating…" : action.label}
              </button>
            ))
          )}
        </div>
      )}
      {discard && (
        <div className="ws-discard" role="alert">
          <p>Discard this unsaved note?</p>
          <button className="ws-secondary" onClick={() => setDiscard(null)}>
            Keep writing
          </button>
          <button
            className="ws-button"
            onClick={() => {
              setDiscard(null);
              setDirty(false);
              setEditing(false);
              if (discard === "close") close();
            }}
          >
            Discard
          </button>
        </div>
      )}
      <Notes
        gateway={gateway}
        visit={visit}
        editing={editing}
        edit={(value) => {
          if (value) {
            setConfirm(null);
            setSaved(false);
            setEditing(true);
          } else leave("cancel");
        }}
        onDirty={() => setDirty(true)}
        lock={setBusy}
        onSaved={() => {
          setDirty(false);
          setEditing(false);
          setDiscard(null);
          setSaved(false);
        }}
      />
    </Modal>
  );
}
