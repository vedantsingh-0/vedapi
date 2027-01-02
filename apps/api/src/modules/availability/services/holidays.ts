import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { occupiedStatuses } from "../../booking/services/occupied.js";
import { calendarDate, homeStart, indiaDay } from "./india-time.js";

const fullDay = {
  type: "HOLIDAY",
  isActive: true,
  startTime: null,
  endTime: null,
} as const;
const today = () => indiaDay(new Date());
const upcoming = () => ({ ...fullDay, date: { gte: calendarDate(today()) } });
const dayRange = (date: string) => {
  const start = homeStart(date, "00:00");
  return { gte: start, lt: new Date(+start + 86400000) };
};
const booked = { status: { in: occupiedStatuses } };
const call: Prisma.IntroCallWhereInput = {
  status: { in: ["REQUESTED", "CONFIRMED"] },
};
const activeVisit: Prisma.HomeVisitWhereInput = {
  status: { in: ["ON_THE_WAY", "ARRIVED", "IN_SESSION"] },
};
export async function lockProvider(db: Prisma.TransactionClient, id: string) {
  await db.$queryRaw`SELECT id FROM physiotherapists WHERE id = ${id} FOR UPDATE`;
}
export async function onHoliday(
  db: Prisma.TransactionClient,
  physiotherapistId: string,
  start: Date,
) {
  return db.availabilityException.findFirst({
    where: {
      ...fullDay,
      physiotherapistId,
      date: calendarDate(indiaDay(start)),
    },
    select: { id: true },
  });
}
export async function requireWorkingDay(
  db: Prisma.TransactionClient,
  id: string,
  start: Date,
) {
  if (await onHoliday(db, id, start)) {
    throw ApiError.conflict(
      "HOLIDAY",
      "The physiotherapist is on holiday on this date.",
    );
  }
}
export async function guardVisit(
  db: Prisma.TransactionClient,
  id: string,
  physiotherapistId: string,
) {
  await lockProvider(db, physiotherapistId);
  const visit = await db.booking.findFirst({
    where: { id, physiotherapistId },
    select: { scheduledStart: true },
  });
  if (!visit)
    throw ApiError.conflict(
      "ASSIGNMENT_CHANGED",
      "This appointment has been reassigned.",
    );
  await requireWorkingDay(db, physiotherapistId, visit.scheduledStart);
}

async function own(userId: string) {
  const p = await prisma.physiotherapist.findFirst({
    where: { userId, isActive: true },
    select: { id: true },
  });
  if (!p)
    throw ApiError.forbidden(
      "FORBIDDEN",
      "An active physiotherapist profile is required.",
    );
  return p.id;
}

export async function myHolidays(userId: string) {
  const rows = await prisma.availabilityException.findMany({
    where: { ...upcoming(), physiotherapistId: await own(userId) },
    select: { id: true, date: true },
    orderBy: { date: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    date: r.date.toISOString().slice(0, 10),
  }));
}

export async function setHoliday(userId: string, date: string) {
  const physiotherapistId = await own(userId);
  if (date < today())
    throw ApiError.badRequest("PAST_DATE", "Choose today or a future date.");
  return prisma.$transaction(async (tx) => {
    await lockProvider(tx, physiotherapistId);
    const day = calendarDate(date);
    const existing = await onHoliday(
      tx,
      physiotherapistId,
      homeStart(date, "12:00"),
    );
    const scheduledStart = dayRange(date);
    const where = { physiotherapistId, scheduledStart, ...booked };
    if (
      await tx.booking.findFirst({
        where: { ...where, homeVisit: activeVisit },
        select: { id: true },
      })
    ) {
      throw ApiError.conflict(
        "VISIT_ACTIVE",
        "A visit is underway. Finish it before marking this day off.",
      );
    }
    const holiday =
      existing ??
      (await tx.availabilityException.create({
        data: { ...fullDay, date: day, physiotherapistId },
        select: { id: true },
      }));
    const visits = await tx.booking.count({ where });
    const calls = await tx.introCall.count({
      where: { physiotherapistId, preferredAt: scheduledStart, ...call },
    });
    return { ...holiday, date, visits, calls };
  });
}
export async function removeHoliday(userId: string, id: string) {
  const physiotherapistId = await own(userId);
  await prisma.$transaction(async (tx) => {
    await lockProvider(tx, physiotherapistId);
    const result = await tx.availabilityException.deleteMany({
      where: { id, physiotherapistId, ...upcoming() },
    });
    if (!result.count)
      throw ApiError.notFound("NOT_FOUND", "Holiday not found.");
  });
}

// Match the local calendar date, not the UTC date of an early-morning visit.
export async function patientHolidays(userId: string) {
  const visits = await prisma.booking.findMany({
    where: {
      ...booked,
      patient: { userId, isActive: true },
      scheduledStart: { gte: dayRange(today()).gte },
      physiotherapist: { availabilityExceptions: { some: upcoming() } },
    },
    select: {
      id: true,
      scheduledStart: true,
      physiotherapist: {
        select: {
          availabilityExceptions: { where: upcoming(), select: { date: true } },
        },
      },
    },
  });
  return visits
    .filter((v) =>
      v.physiotherapist.availabilityExceptions.some(
        (e) => e.date.toISOString().slice(0, 10) === indiaDay(v.scheduledStart),
      ),
    )
    .map((v) => v.id);
}

export async function adminHolidays() {
  const days = await prisma.availabilityException.findMany({
    where: upcoming(),
    select: {
      id: true,
      date: true,
      physiotherapistId: true,
      physiotherapist: { select: { id: true, displayName: true } },
    },
    orderBy: { date: "asc" },
  });
  if (!days.length) return [];
  const filters = days.map((d) => ({
    physiotherapistId: d.physiotherapistId,
    scheduledStart: dayRange(d.date.toISOString().slice(0, 10)),
  }));
  const [visits, calls] = await Promise.all([
    prisma.booking.findMany({
      where: { ...booked, OR: filters },
      orderBy: { scheduledStart: "asc" },
      select: {
        id: true,
        physiotherapistId: true,
        scheduledStart: true,
        visitType: true,
        patient: { select: { firstName: true, lastName: true } },
        service: { select: { name: true } },
        homeVisit: { select: { status: true } },
        status: true,
      },
    }),
    prisma.introCall.findMany({
      where: {
        ...call,
        OR: filters.map((f) => ({
          physiotherapistId: f.physiotherapistId,
          preferredAt: f.scheduledStart,
        })),
      },
      select: { physiotherapistId: true, preferredAt: true },
    }),
  ]);
  return days.map((d) => {
    const date = d.date.toISOString().slice(0, 10);
    const matches = (physiotherapistId: string, start: Date) =>
      d.physiotherapistId === physiotherapistId && date === indiaDay(start);
    return {
      id: d.id,
      date,
      provider: d.physiotherapist,
      calls: calls.filter((c) => matches(c.physiotherapistId, c.preferredAt))
        .length,
      visits: visits
        .filter((v) => matches(v.physiotherapistId, v.scheduledStart))
        .map((v) => ({
          id: v.id,
          scheduledStart: v.scheduledStart,
          service: v.service.name,
          visitType: v.visitType,
          patient: [v.patient.firstName, v.patient.lastName].join(" ").trim(),
          canReplace:
            +v.scheduledStart > Date.now() &&
            (v.visitType === "CLINIC_VISIT" ||
              ["ASSIGNED", "ACCEPTED"].includes(v.homeVisit?.status ?? "")),
        })),
    };
  });
}
