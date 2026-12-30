import { useEffect, useState } from "react";
import { api } from "@/api/client";
import {
  lookup,
  readiness,
  treatments,
  zones,
  type Setup,
} from "./visit-settings";
import { pilotLocalities } from "@/visits/localities";
import { message, type Gateway } from "./gateway";
import "./setup.css";

export function SetupReminder({
  gateway,
  open,
}: {
  gateway: Gateway;
  open: () => void;
}) {
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([lookup(), gateway.hours()])
      .then(([setup, hours]) => {
        if (!active) return;
        const { missing } = readiness(
          setup,
          hours.some((h) => h.isActive),
        );
        setNotice(
          missing.length
            ? "Home visits are off. Add " +
                missing.join(" and ") +
                " to appear in patient searches."
            : "Home visits are on. Review your treatments, service areas and hours.",
        );
      })
      .catch(() => {
        if (active) setNotice("Couldn’t check your home visit settings.");
      });
    return () => {
      active = false;
    };
  }, [gateway]);
  return notice ? (
    <div className="vs-status vs-reminder" role="status">
      <span>{notice}</span>
      <button className="ws-link" type="button" onClick={open}>
        Open availability
      </button>
    </div>
  ) : null;
}

export function VisitSetup({ hasHours }: { hasHours: boolean }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    let current = true;
    setError("");
    lookup()
      .then((data) => {
        if (current) setSetup(data);
      })
      .catch((e) => {
        if (current) setError(message(e));
      });
    return () => {
      current = false;
    };
  }, [revision]);
  async function change(id: string, enabled: boolean, zone: boolean) {
    if (!setup || busy) return;
    setSaved(false);
    setBusy(true);
    setError("");
    const selected = zone
      ? setup.areas.find((a) => a.name === "Varanasi: " + id)
      : setup.selected.find((s) => s.serviceId === id);
    try {
      if (selected)
        await api.patch(
          zone ? zones + "/" + selected.id : treatments + "/" + id,
          { isActive: enabled },
        );
      else if (zone)
        await api.post(zones, {
          name: "Varanasi: " + id,
          city: "Varanasi",
          state: "Uttar Pradesh",
        });
      else await api.post(treatments, { serviceId: id });
      setSetup(await lookup());
      setSaved(true);
    } catch (e) {
      setError(message(e));
      setSetup(null);
    } finally {
      setBusy(false);
    }
  }
  const { offers, coverage, missing } = readiness(setup, hasHours);
  const existing = coverage?.filter((a) => !a.name.startsWith("Varanasi: "));
  return (
    <section className="ws-panel vs-panel">
      <h2>Home visit setup</h2>
      {error && (
        <div role="alert" className="ws-alert">
          {error}{" "}
          <button
            type="button"
            className="ws-link"
            onClick={() => reload((v) => v + 1)}
          >
            Reload settings
          </button>
        </div>
      )}
      {!setup && !error && (
        <p role="status">Loading your treatments and areas…</p>
      )}
      {setup && (
        <>
          <p role="status" className="vs-status">
            {busy
              ? "Saving…"
              : (saved ? "Saved. " : "") +
                (missing.length
                  ? "Still needed: " + missing.join(", ") + "."
                  : "Home visits enabled during your weekly hours.")}
          </p>
          <p className="ws-muted">
            Select the treatments you offer and the areas you visit. Changes
            save automatically. Patients can find you only for those treatments
            and areas.
          </p>
          <div className="vs-grid">
            <fieldset disabled={busy}>
              <legend>Treatments · {offers?.length ?? 0} selected</legend>
              {!setup.catalog.length && (
                <p>
                  No active home treatments. Ask your administrator to check the
                  catalogue.
                </p>
              )}
              {setup.catalog.map((s) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    checked={offers?.some((t) => t.id === s.id) ?? false}
                    onChange={(e) => void change(s.id, e.target.checked, false)}
                  />
                  {s.name}
                </label>
              ))}
            </fieldset>
            <fieldset disabled={busy}>
              <legend>
                Service areas · Varanasi ({coverage?.length ?? 0} active)
              </legend>
              {pilotLocalities.map((z) => (
                <label key={z}>
                  <input
                    type="checkbox"
                    checked={
                      coverage?.some((a) => a.name === "Varanasi: " + z) ??
                      false
                    }
                    onChange={(e) => void change(z, e.target.checked, true)}
                  />
                  {z}
                </label>
              ))}
              {existing?.map((a) => (
                <p key={a.id}>
                  Existing coverage: {a.name}. This may also cover localities
                  not checked above.
                </p>
              ))}
            </fieldset>
          </div>
        </>
      )}
    </section>
  );
}
