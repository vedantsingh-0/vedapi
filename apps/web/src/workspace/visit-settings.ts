import { api } from "@/api/client";
import { services, type Service } from "@/visits/api";

type Setting = { id: string; isActive: boolean };
type Area = Setting & { name: string };
export type Setup = {
  catalog: Service[];
  selected: (Setting & { serviceId: string })[];
  areas: Area[];
};
export const treatments = "/api/services/me/services";
export const zones = "/api/service-areas";
export async function lookup(): Promise<Setup> {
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
export function readiness(setup: Setup | null, hasHours: boolean) {
  const offers = setup?.catalog.filter((s) =>
    setup.selected.some((p) => p.serviceId === s.id && p.isActive),
  );
  const coverage = setup?.areas.filter((a) => a.isActive);
  const missing = [
    !offers?.length && "treatments",
    !coverage?.length && "service areas",
    !hasHours && "weekly hours",
  ].filter(Boolean);
  return { offers, coverage, missing };
}
