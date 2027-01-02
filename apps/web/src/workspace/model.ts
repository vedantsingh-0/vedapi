import type { Clinic } from "@/visits/api";
import type {
  AssignedBooking,
  AssignedHomeVisit,
  SchedulePatient,
  ScheduleAddress,
} from "@/schedule/types";
import { availableHomeVisitActions } from "@/schedule/logic";

export type Section =
  | "Dashboard"
  | "Schedule"
  | "Requests"
  | "Intro calls"
  | "Visit tracking"
  | "Patients"
  | "Session notes"
  | "Availability"
  | "Profile";
export type Filter = "All" | "Home" | "Clinic";
export interface Appointment {
  id: string;
  type: "Home" | "Clinic";
  status: string;
  bookingStatus: string;
  patient: SchedulePatient;
  service: string;
  address?: ScheduleAddress | null;
  clinic?: Clinic | null;
  start: string;
  end: string;
  minutes: number;
  homeVisitId?: string;
}
export interface Schedule {
  visits: Appointment[];
  errors: string[];
}
export const statuses: Record<string, string> = {
  HOLIDAY: "Holiday · Awaiting reassignment",
  REQUESTED: "Requested",
  ASSIGNED: "New request",
  ACCEPTED: "Confirmed",
  CONFIRMED: "Confirmed",
  ON_THE_WAY: "On the way",
  ARRIVED: "Arrived",
  IN_SESSION: "In session",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  RESCHEDULED: "Rescheduled",
  NO_SHOW: "No-show",
  DECLINED: "Declined",
  EXPIRED: "Expired",
};
export const pending = (v: Appointment) =>
  v.status === "REQUESTED" || v.status === "ASSIGNED";
export const inactive = (v: Appointment) =>
  ["CANCELLED", "DECLINED", "EXPIRED", "NO_SHOW"].includes(v.status);
export function markHolidayVisits(visits: Appointment[], dates: string[]) {
  const holidays = new Set(dates);
  return visits.map(v => holidays.has(dayKey(v.start)) && !inactive(v) && v.status !== "COMPLETED"
    ? { ...v, status: "HOLIDAY" } : v);
}
export const writable = (v: Appointment) => v.status !== "HOLIDAY" &&
  ["REQUESTED", "ACCEPTED", "CONFIRMED", "COMPLETED"].includes(v.bookingStatus);
export const displayName = (p: SchedulePatient) =>
  [p.firstName, p.lastName].filter(Boolean).join(" ").trim() || "Patient";
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
export function actions(v: Appointment, pastStart = false) {
  if (v.status === "HOLIDAY") return [];
  if (v.homeVisitId) return availableHomeVisitActions(v.status, pastStart);
  if (v.type === "Clinic" && v.status === "REQUESTED")
    return [
      { slug: "accept", label: "Accept" },
      { slug: "decline", label: "Decline" },
    ] as const;
  return [];
}
export type Action = ReturnType<typeof actions>[number];
export function appointments(
  bookings: AssignedBooking[],
  homes: AssignedHomeVisit[],
  requests: AssignedBooking[],
) {
  const byId = new Map<string, Appointment>();
  for (const b of [...bookings, ...requests]) {
    if (!b.patient) continue;
    byId.set(b.id, {
      id: b.id,
      type: b.visitType === "HOME_VISIT" ? "Home" : "Clinic",
      patient: b.patient,
      status: b.status,
      bookingStatus: b.status,
      service: b.service?.name ?? "Physiotherapy",
      start: b.scheduledStart,
      end: b.scheduledEnd,
      minutes: b.durationMinutes,
      clinic: b.clinic,
      address: b.patientAddress,
    });
  }
  for (const v of homes) {
    const b = v.booking;
    byId.set(v.bookingId, {
      id: v.bookingId,
      homeVisitId: v.id,
      type: "Home",
      patient: b.patient,
      service: b.service.name,
      status: v.status,
      bookingStatus: b.status,
      start: b.scheduledStart,
      end: b.scheduledEnd,
      minutes: b.durationMinutes,
      address: b.patientAddress,
    });
  }
  return [...byId.values()].sort(
    (a, b) => Date.parse(a.start) - Date.parse(b.start),
  );
}
export function findMatches(visits: Appointment[], search: string) {
  const q = search.trim().toLowerCase();
  return visits.filter((v) =>
    [
      displayName(v.patient),
      v.service,
      v.type,
      statuses[v.status],
      v.patient.phone,
    ].some((x) => x?.toLowerCase().includes(q)),
  );
}
export function patients(visits: Appointment[]) {
  const groups = new Map<string, Appointment[]>();
  for (const v of visits) {
    const list = groups.get(v.patient.id) ?? [];
    list.push(v);
    groups.set(v.patient.id, list);
  }
  return Array.from(groups.values()).sort((a, b) =>
    displayName(a[0].patient).localeCompare(displayName(b[0].patient)),
  );
}
export function summary(visits: Appointment[]) {
  const active = visits.filter((v) => !inactive(v));
  const done = active.filter((v) => v.status === "COMPLETED").length;
  const home = active.filter((v) => v.type === "Home").length;
  return { total: active.length, done, home, clinic: active.length - home };
}
const offset = 330 * 60000;
export const dayKey = (value: number | string = Date.now()) =>
  new Date(new Date(value).getTime() + offset).toISOString().slice(0, 10);
export const noon = (date: string) => new Date(date + "T12:00:00+05:30");
export const shift = (date: string, days: number) =>
  dayKey(noon(date).getTime() + days * 86400000);
export const monthStart = (date: string) => date.slice(0, 7) + "-01";
export function changeMonth(date: string, n: number) {
  const d = noon(monthStart(date));
  d.setUTCMonth(d.getUTCMonth() + n);
  return dayKey(d.getTime());
}
export function daysInGrid(month: string) {
  const first = monthStart(month);
  const before = (noon(first).getUTCDay() + 6) % 7;
  const days = noon(changeMonth(month, 1)).getTime() - noon(first).getTime();
  return Array.from(
    { length: Math.ceil((days / 86400000 + before) / 7) * 7 },
    (_, i) => shift(first, i - before),
  );
}
export function formatDay(
  key: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  },
) {
  return noon(key).toLocaleDateString("en-IN", {
    ...options,
    timeZone: "Asia/Kolkata",
  });
}
const clock = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
export const time = (iso: string) => clock.format(new Date(iso)).toUpperCase();
export const shortDate = (iso: string) =>
  formatDay(dayKey(iso), { day: "numeric", month: "short", year: "numeric" });
export const weekdayNames = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export function dayTitle(date: string, today: string) {
  return date === today
    ? "Today"
    : date === shift(today, 1)
      ? "Tomorrow"
      : date === shift(today, -1)
        ? "Yesterday"
        : formatDay(date, { day: "numeric", month: "short" });
}
