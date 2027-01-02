import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { occupiedStatuses } from "../../booking/services/occupied.js";
import { fitsWorkingHours, getDayOfWeek } from "./availability.js";
import { calendarDate, homeStart, indiaDay, indiaTime } from "./india-time.js";

// Explicit allowlist for patient-facing results. No contact or verification data.
export const profileFields = {
  id: true,
  displayName: true,
  qualification: true,
  specialization: true,
  yearsOfExperience: true,
  bio: true,
} as const;

export type Profile = {
  id: string;
  displayName: string;
  qualification: string | null;
  specialization: string | null;
  yearsOfExperience: number | null;
  bio: string | null;
};

export function publicProfile(p: Profile) {
  return {
    id: p.id,
    displayName: p.displayName,
    ...(p.qualification?.trim() && { qualification: p.qualification.trim() }),
    ...(p.specialization?.trim() && {
      specialization: p.specialization.trim(),
    }),
    ...(p.yearsOfExperience &&
      p.yearsOfExperience > 0 && { yearsOfExperience: p.yearsOfExperience }),
    ...(p.bio?.trim() && { bio: p.bio.trim() }),
  };
}

// Only expose bookable start times, never appointment records or patient details.
function group<T extends { physiotherapistId: string }>(items: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of items) {
    const group = groups.get(row.physiotherapistId);
    if (group) group.push(row);
    else groups.set(row.physiotherapistId, [row]);
  }
  return groups;
}

// Load a single day for the whole candidate set, not four queries per person.
export async function openingsFor(
  ids: string[],
  preferred: Date,
  minutes: number,
  isCall = false,
  db: Prisma.TransactionClient = prisma,
) {
  const results = new Map<string, ReturnType<typeof calculate>>();
  if (!ids.length) return results;
  const start = homeStart(indiaDay(preferred), "00:00");
  const { hours, exceptions, visits, calls } = await loadSchedule(
    db, ids, preferred, preferred, [getDayOfWeek(calendarDate(indiaDay(preferred)))],
  );
  const bySlot = group(hours),
    byException = group(exceptions),
    byVisit = group(visits),
    byCall = group(calls);
  const now = Date.now();
  for (const id of ids)
    results.set(
      id,
      calculate(
        start,
        preferred,
        minutes,
        isCall,
        now,
        bySlot.get(id) ?? [],
        byException.get(id) ?? [],
        byVisit.get(id) ?? [],
        byCall.get(id) ?? [],
      ),
    );
  return results;
}

// Fetch a whole date range once, even for a 20-visit alternate-day plan.
async function loadSchedule(
  db: Prisma.TransactionClient,
  ids: string[],
  first: Date,
  last: Date,
  days: ReturnType<typeof getDayOfWeek>[],
) {
  const day = indiaDay(first);
  const start = homeStart(day, "00:00");
  const end = new Date(+homeStart(indiaDay(last), "00:00") + 86400000);
  const date = calendarDate(day);
  const physiotherapistId = { in: ids };
  const [hours, exceptions, visits, calls] = await Promise.all([
    db.availabilitySlot.findMany({
      where: {
        physiotherapistId,
        dayOfWeek: { in: days },
        isActive: true,
      },
      select: { physiotherapistId: true, dayOfWeek: true, startTime: true, endTime: true },
    }),
    db.availabilityException.findMany({
      where: {
        physiotherapistId,
        isActive: true,
        date: { gte: date, lt: new Date(+calendarDate(indiaDay(last)) + 86400000) },
      },
      select: { physiotherapistId: true, date: true, startTime: true, endTime: true },
    }),
    db.booking.findMany({
      where: {
        physiotherapistId,
        status: { in: occupiedStatuses },
        scheduledStart: { lt: end },
        scheduledEnd: { gt: start },
      },
      select: {
        physiotherapistId: true,
        scheduledStart: true,
        scheduledEnd: true,
      },
    }),
    db.introCall.findMany({
      where: {
        physiotherapistId,
        status: "CONFIRMED",
        preferredAt: { gt: new Date(+start - 1800000), lt: end },
      },
      select: { physiotherapistId: true, preferredAt: true },
    }),
  ]);
  return { hours, exceptions, visits, calls };
}

export async function repeatOpenings(
  db: Prisma.TransactionClient,
  id: string,
  patientId: string,
  starts: Date[],
  minutes: number,
) {
  const days = starts.map((s) => getDayOfWeek(calendarDate(indiaDay(s))));
  const first = starts[0], last = starts[starts.length - 1];
  const [schedule, patientVisits] = await Promise.all([
    loadSchedule(db, [id], first, last, [...new Set(days)]),
    db.booking.findMany({
      where: {
        patientId,
        status: { in: occupiedStatuses },
        scheduledEnd: { gt: homeStart(indiaDay(first), "00:00") },
        scheduledStart: { lt: new Date(+homeStart(indiaDay(last), "00:00") + 86400000) },
      },
      select: { scheduledStart: true, scheduledEnd: true },
    }),
  ]);
  const visits = [...schedule.visits, ...patientVisits];
  const now = Date.now();
  return starts.map((preferred, i) => {
    const day = indiaDay(preferred);
    const start = homeStart(day, "00:00");
    const end = +start + 86400000;
    return calculate(
      start, preferred, minutes, false, now,
      schedule.hours.filter((slot) => slot.dayOfWeek === days[i]),
      schedule.exceptions.filter((e) => e.date.toISOString().slice(0, 10) === day),
      visits.filter((v) => +v.scheduledStart < end && +v.scheduledEnd > +start),
      schedule.calls.filter((c) => +c.preferredAt < end && +c.preferredAt + 1800000 > +start),
    );
  });
}

export async function openings(
  id: string,
  preferred: Date,
  minutes: number,
  isCall = false,
) {
  return (await openingsFor([id], preferred, minutes, isCall)).get(id)!;
}
function calculate(
  start: Date,
  preferred: Date,
  minutes: number,
  isCall: boolean,
  now: number,
  slots: Parameters<typeof fitsWorkingHours>[2],
  exceptions: Parameters<typeof fitsWorkingHours>[3],
  visits: { scheduledStart: Date; scheduledEnd: Date }[],
  calls: { preferredAt: Date }[],
) {
  const free = (minute: number) => {
    const from = +start + minute * 60000;
    const until = from + minutes * 60000;
    return (
      from > now &&
      (!isCall || from <= now + 30 * 86400000) &&
      fitsWorkingHours(minute, minute + minutes, slots, exceptions) &&
      !visits.some(
        (v) => +v.scheduledStart < until && +v.scheduledEnd > from,
      ) &&
      !calls.some(
        (c) => +c.preferredAt < until && +c.preferredAt + 1800000 > from,
      )
    );
  };
  const availableTimes: string[] = [];
  for (
    let i = isCall ? 540 : 0;
    i + minutes <= (isCall ? 1080 : 1439);
    i += isCall ? 30 : 15
  ) {
    if (free(i)) availableTimes.push(indiaTime(new Date(+start + i * 60000)));
  }
  const requested = (+preferred - +start) / 60000;
  const available =
    Number.isInteger(requested) &&
    requested + minutes < 1440 &&
    free(requested);
  if (available && !availableTimes.includes(indiaTime(preferred))) {
    availableTimes.push(indiaTime(preferred));
    availableTimes.sort();
  }
  return { available, availableTimes };
}
