import { prisma } from "../../../db.js";
import { occupiedStatuses } from "../../booking/services/occupied.js";
import { fitsWorkingHours, workingDay } from "./availability.js";
import { homeStart, indiaDay, indiaTime } from "./india-time.js";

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
export async function openings(
  physiotherapistId: string,
  preferred: Date,
  minutes: number,
  isCall = false,
) {
  const day = indiaDay(preferred);
  const start = homeStart(day, "00:00");
  const end = new Date(+start + 86400000);
  const [hours, visits, calls] = await Promise.all([
    workingDay(day, physiotherapistId),
    prisma.booking.findMany({
      where: {
        physiotherapistId,
        status: { in: occupiedStatuses },
        scheduledStart: { lt: end },
        scheduledEnd: { gt: start },
      },
      select: { scheduledStart: true, scheduledEnd: true },
    }),
    prisma.introCall.findMany({
      where: {
        physiotherapistId,
        status: "CONFIRMED",
        preferredAt: { gt: new Date(+start - 1800000), lt: end },
      },
      select: { preferredAt: true },
    }),
  ]);
  const now = Date.now();
  const free = (minute: number) => {
    const from = +start + minute * 60000;
    const until = from + minutes * 60000;
    return (
      from > now &&
      (!isCall || from <= now + 30 * 86400000) &&
      fitsWorkingHours(
        minute,
        minute + minutes,
        hours.slots,
        hours.exceptions,
      ) &&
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
