/**
 * Pure schedule logic (no I/O, fully unit-testable).
 *
 * Timezone policy: the backend stores instants (ISO-8601 UTC). "Today" is a
 * LOCAL calendar day, so all day grouping uses the client's local Date parts
 * (getFullYear/getMonth/getDate) - never the UTC ISO date substring - to avoid
 * off-by-one day errors near midnight.
 */

export type HomeVisitStatus =
  | "REQUESTED"
  | "ASSIGNED"
  | "ACCEPTED"
  | "ON_THE_WAY"
  | "ARRIVED"
  | "IN_SESSION"
  | "COMPLETED"
  | "CANCELLED"
  | "NO_SHOW";

export interface HomeVisitAction {
  /** allow-listed path segment: PATCH /api/home-visits/:bookingId/<slug> */
  slug: "accept" | "on-the-way" | "start" | "complete" | "no-show";
  label: string;
}

/**
 * Actions available to the assigned physiotherapist for a home visit status.
 *
 * This MIRRORS the backend's VALID_TRANSITIONS (status-transitions.ts) plus the
 * physio actions available in the schedule.
 * The frontend mapping is UX-only: the backend re-validates every transition and
 * role - a mismatch can only cause a visible error, never an unauthorized action.
 *
 * ASSIGNED -> ACCEPTED -> (optional ON_THE_WAY) -> IN_SESSION -> COMPLETED
 * A confirmed, unstarted visit can be marked missed after its scheduled start.
 */
const HOME_VISIT_ACTIONS: Record<HomeVisitStatus, readonly HomeVisitAction[]> = {
  REQUESTED: [],
  ASSIGNED: [{ slug: "accept", label: "Accept" }],
  ACCEPTED: [
    { slug: "start", label: "Start session" },
    { slug: "on-the-way", label: "On the way (optional)" },
  ],
  ON_THE_WAY: [{ slug: "start", label: "Start session" }],
  ARRIVED: [{ slug: "start", label: "Start session" }],
  IN_SESSION: [{ slug: "complete", label: "Complete" }],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export function canReportMissedVisit(status: string, bookingStatus: string) {
  return bookingStatus === "CONFIRMED" &&
    ["ACCEPTED", "ON_THE_WAY", "ARRIVED"].includes(status);
}

export function availableHomeVisitActions(
  status: string,
  pastStart = false,
): readonly HomeVisitAction[] {
  const actions = HOME_VISIT_ACTIONS[status as HomeVisitStatus] ?? [];
  if (pastStart && canReportMissedVisit(status, "CONFIRMED")) {
    return [...actions, { slug: "no-show", label: "Patient not available" }];
  }
  return actions;
}

/** Local calendar-day key (YYYY-M-D of local parts) for a Date. */
export function dayKeyFromDate(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * Local calendar-day key for an ISO instant. Empty string for invalid input so
 * unparseable dates can never silently land in "today".
 */
export function localDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return dayKeyFromDate(d);
}

/** Local midnight of the day `offsetDays` away from today (0 = today). */
export function startOfLocalDay(offsetDays = 0): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d;
}

/** Filter items whose ISO instant falls on the LOCAL calendar day `day`. */
export function filterByLocalDay<T>(
  items: readonly T[],
  day: Date,
  getIso: (item: T) => string,
): T[] {
  const key = dayKeyFromDate(day);
  return items.filter((item) => localDayKey(getIso(item)) === key);
}

/** Chronological ascending sort by ISO instant (stable, no mutation). */
export function sortByInstant<T>(items: readonly T[], getIso: (item: T) => string): T[] {
  return [...items].sort((a, b) => Date.parse(getIso(a)) - Date.parse(getIso(b)));
}

/** Local 12/24-hour time label (e.g. "10:00 AM"), empty string if invalid. */
export function formatLocalTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Human label for a selected day: "Today - Mon, Oct 14", etc. */
export function describeDay(day: Date, offsetDays: number): string {
  const date = day.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  if (offsetDays === 0) return `Today - ${date}`;
  if (offsetDays === 1) return `Tomorrow - ${date}`;
  if (offsetDays === -1) return `Yesterday - ${date}`;
  return date;
}
