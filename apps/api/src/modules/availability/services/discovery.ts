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
) {
  const results = new Map<string, ReturnType<typeof calculate>>();
  if (!ids.length) return results;
  const day = indiaDay(preferred);
  const start = homeStart(day, "00:00");
  const end = new Date(+start + 86400000);
  const date = calendarDate(day);
  const physiotherapistId = { in: ids };
  const [hours, exceptions, visits, calls] = await Promise.all([
    prisma.availabilitySlot.findMany({
      where: {
        physiotherapistId,
        dayOfWeek: getDayOfWeek(date),
        isActive: true,
      },
      select: { physiotherapistId: true, startTime: true, endTime: true },
    }),
    prisma.availabilityException.findMany({
      where: {
        physiotherapistId,
        isActive: true,
        date: { gte: date, lt: new Date(+date + 86400000) },
      },
      select: { physiotherapistId: true, startTime: true, endTime: true },
    }),
    prisma.booking.findMany({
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
    prisma.introCall.findMany({
      where: {
        physiotherapistId,
        status: "CONFIRMED",
        preferredAt: { gt: new Date(+start - 1800000), lt: end },
      },
      select: { physiotherapistId: true, preferredAt: true },
    }),
  ]);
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
