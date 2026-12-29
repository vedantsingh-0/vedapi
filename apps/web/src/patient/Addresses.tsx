import { useEffect, useState } from "react";
import { MapPin, Plus, Pencil, Trash2, Star } from "lucide-react";
import type { ScheduleAddress } from "@/schedule/types";
import { AddressForm } from "@/visits/BookingForm";
import { errorMessage, type Visit } from "@/visits/api";
import { Modal } from "@/workspace/ui";
import { addressText, type PatientGateway, type AddressInput } from "./gateway";
import { closed } from "./model";

type Action =
  | { kind: "add" }
  | { kind: "edit" | "remove" | "default"; address: ScheduleAddress };
export function Addresses({
  gateway,
  demo = false,
  patientId,
  visits,
}: {
  gateway: PatientGateway;
  demo?: boolean;
  patientId: string;
  visits: Visit[];
}) {
  const [items, setItems] = useState<ScheduleAddress[] | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    gateway
      .addresses(patientId)
      .then(({ patient }) => {
        if (active) setItems(patient.addresses);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [gateway, patientId, retry]);
  const linked = (id: string) =>
    visits.some((v) => !closed(v) && v.booking.patientAddress?.id === id);
  const change = (a: Action | null) => {
    if (!busy) {
      setError("");
      setAction(a);
    }
  };
  async function save(a: Action, data?: AddressInput) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (a.kind === "add" && data) await gateway.saveAddress(patientId, data);
      if (a.kind === "edit" && data)
        await gateway.updateAddress(patientId, a.address.id, data);
      if (a.kind === "remove")
        await gateway.deleteAddress(patientId, a.address.id);
      if (a.kind === "default")
        await gateway.makeDefault(patientId, a.address.id);
      setAction(null);
      setItems(null);
      setRetry((n) => n + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="ws-page-head pt-title">
        <div>
          <h1>Saved addresses</h1>
          <p className="ws-muted">Choose a default address for new bookings.</p>
        </div>
        <button
          className="ws-button"
          disabled={busy || !items}
          onClick={() => change({ kind: "add" })}
        >
          <Plus />
          Add address
        </button>
      </div>
      {error && !action && (
        <div role="alert" className="ws-alert">
          {error}{" "}
          <button className="ws-link" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      {!items && !error && <p role="status">Loading addresses…</p>}
      {items?.length === 0 && (
        <div className="ws-panel ws-empty">
          Add your first address to book a home visit.
        </div>
      )}
      <div className="pt-address-grid">
        {items?.map((a) => (
          <section className="ws-panel pt-address" key={a.id}>
            <div className="ws-row">
              <h2 className="pt-inline">
                <MapPin />
                {a.label}
              </h2>
              {a.isDefault && (
                <span className="ws-status s-ACCEPTED">Default</span>
              )}
            </div>
            <p>{addressText(a)}</p>
            {a.latitude != null && a.longitude != null && (
              <small>Location pin saved</small>
            )}
            {linked(a.id) && (
              <small>
                In use for an active booking. Add a new address to book
                elsewhere.
              </small>
            )}
            <div className="ws-actions">
              {!a.isDefault && (
                <button
                  className="ws-link"
                  disabled={busy}
                  onClick={() => void save({ kind: "default", address: a })}
                >
                  <Star />
                  Make default
                </button>
              )}
              {!linked(a.id) && (
                <>
                  <button
                    className="ws-link"
                    disabled={busy}
                    onClick={() => change({ kind: "edit", address: a })}
                  >
                    <Pencil />
                    Edit
                  </button>
                  <button
                    className="ws-link pt-danger"
                    disabled={busy}
                    onClick={() => change({ kind: "remove", address: a })}
                  >
                    <Trash2 />
                    Remove
                  </button>
                </>
              )}
            </div>
          </section>
        ))}
      </div>
      {action && (
        <Modal
          title={action.kind === "remove" ? "Remove address?" : "Visit address"}
          onClose={() => change(null)}
        >
          {error && (
            <p role="alert" className="ws-alert">
              {error}
            </p>
          )}
          {action.kind === "remove" ? (
            <>
              <p>{addressText(action.address)}</p>
              <p>
                Removing this address also removes it from past visit details.
              </p>
              <div className="ws-actions">
                <button
                  className="ws-secondary"
                  disabled={busy}
                  onClick={() => change(null)}
                >
                  Keep address
                </button>
                <button
                  className="ws-button pt-red"
                  disabled={busy}
                  onClick={() => void save(action)}
                >
                  {busy ? "Removing…" : "Remove address"}
                </button>
              </div>
            </>
          ) : (
            <AddressForm
              demo={demo}
              initial={action.kind === "edit" ? action.address : undefined}
              onClose={() => change(null)}
              busy={busy}
              onAdd={(data) => void save(action, data)}
            />
          )}
        </Modal>
      )}
    </>
  );
}
