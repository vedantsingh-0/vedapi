import { awaitingSession } from "@/visits/useRunningLate";
import type { Visit } from "@/visits/api";
import { dayKey } from "@/workspace/model";
export const start = (v: Visit) => v.booking.scheduledStart;
export const closed = (v: Visit) =>
  ["CANCELLED", "COMPLETED", "NO_SHOW", "DECLINED", "EXPIRED"].includes(
    v.status,
  );
export const canRebook = (v: Visit, now = Date.now()) =>
  v.status === "COMPLETED" || (closed(v) && Date.parse(start(v)) < now);
export const canCancel = (v: Visit) =>
  v.type === "Clinic"
    ? ["REQUESTED", "ACCEPTED", "CONFIRMED"].includes(v.status)
    : ["REQUESTED", "ASSIGNED", "ACCEPTED"].includes(v.status);
export function divide(visits: Visit[], now: number) {
  const upcoming: Visit[] = [],
    past: Visit[] = [];
  for (const v of visits) {
    const end = Date.parse(start(v)) + v.booking.durationMinutes * 60000;
    const active =
      v.type !== "Clinic" &&
      (awaitingSession(v.status) ||
        ["ARRIVED", "IN_SESSION"].includes(v.status));
    if (!closed(v) && (active || end > now)) upcoming.push(v);
    else past.push(v);
  }
  return {
    upcoming,
    past: past.reverse(),
    completed: past.filter((v) => v.status === "COMPLETED"),
  };
}
export const dateOf = (v: Visit) => dayKey(start(v));
export function matches(v: Visit, query: string) {
  const fields = [
    v.booking.service.name,
    v.booking.physiotherapist.displayName,
    v.type ?? "Home",
    v.status.replace(/_/g, " "),
  ];
  return fields.join(" ").toLowerCase().includes(query.trim().toLowerCase());
}
export const homeSteps = ["ASSIGNED", "ACCEPTED", "IN_SESSION", "COMPLETED"];
export function stepOf(v: Visit) {
  if (v.status === "REQUESTED") return 0;
  if (v.status === "ON_THE_WAY" || v.status === "ARRIVED") return 1;
  return homeSteps.indexOf(v.status);
}
