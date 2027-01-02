import { api } from "@/api/client";
import { indiaDate, startInstant } from "@/visits/api";

export type Slot = { date: string; startTime: string };
export type Opening = { available: boolean; availableTimes: string[] };

export function previousSlot(instant: string, now = Date.now()): Slot {
  const startTime = new Date(Date.parse(instant) + 330 * 60000)
    .toISOString()
    .slice(11, 16);
  const today = indiaDate(now);
  const date =
    Date.parse(startInstant(today, startTime)) > now
      ? today
      : indiaDate(now + 86400000);
  return { date, startTime };
}

export function buildPlan(first: Slot, count: number, interval: 1 | 2): Slot[] {
  if (
    !first.date ||
    !first.startTime ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 20
  )
    return [];
  const start = Date.parse(first.date + "T00:00:00Z");
  if (
    !Number.isFinite(start) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(first.startTime)
  )
    return [];
  return Array.from({ length: count }, (_, i) => ({
    date: new Date(start + i * interval * 86400000).toISOString().slice(0, 10),
    startTime: first.startTime,
  }));
}

const path = (id: string) =>
  "/api/bookings/" + encodeURIComponent(id) + "/rebook";
export function previewRebook(id: string, slots: Slot[]) {
  return api.post<{ availability: Opening[] }>(path(id) + "/availability", {
    slots,
  });
}
export function requestRebook(id: string, slots: Slot[], key: string) {
  return api.post<{ bookingIds: string[] }>(path(id), { slots }, true, key);
}
