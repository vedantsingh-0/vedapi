import { useEffect, useState } from "react";
import { api } from "@/api/client";
import { services, type Service } from "@/visits/api";
import { pilotLocalities } from "@/visits/localities";
import { message } from "./gateway";
import "./setup.css";

type Setting = { id: string; isActive: boolean };
type Area = Setting & { name: string };
type Setup = {
  catalog: Service[];
  selected: (Setting & { serviceId: string })[];
  areas: Area[];
};
const treatments = "/api/services/me/services";
const zones = "/api/service-areas";
async function lookup(): Promise<Setup> {
  const [catalog, own, areas] = await Promise.all([
    services(),
    api.get<{ services: Setup["selected"] }>(treatments),
    api.get<{ serviceAreas: Area[] }>(zones),
  ]);
  return {
    catalog: catalog.services,
    selected: own.services,
    areas: areas.serviceAreas,
  };
}
export function VisitSetup({ hasHours }: { hasHours: boolean }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
    } catch (e) {
      setError(message(e));
      setSetup(null);
    } finally {
      setBusy(false);
    }
  }
  const offers = setup?.catalog.filter((s) =>
    setup.selected.some((p) => p.serviceId === s.id && p.isActive),
  );
  const coverage = setup?.areas.filter((a) => a.isActive);
  const existing = coverage?.filter((a) => !a.name.startsWith("Varanasi: "));
  const missing = [
    !offers?.length && "treatments",
    !coverage?.length && "service areas",
    !hasHours && "weekly hours",
  ].filter(Boolean);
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
              : missing.length
                ? "Still needed: " + missing.join(", ") + "."
                : "Home visits enabled during your weekly hours."}
          </p>
          <div className="vs-grid">
            <fieldset disabled={busy}>
              <legend>Treatments</legend>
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
              <legend>Service areas · Varanasi</legend>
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
                <p key={a.id}>Existing coverage: {a.name}</p>
              ))}
            </fieldset>
          </div>
        </>
      )}
    </section>
  );
}
