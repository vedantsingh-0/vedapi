import { z } from "zod";
import { BookingStatus, type Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import {
  fitsWorkingHours,
  workingDay,
} from "../availability/services/availability.js";
import {
  homeStart,
  indiaDay,
  indiaTime,
} from "../availability/services/india-time.js";
import { occupiedStatuses } from "../booking/services/occupied.js";

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(value + "T00:00:00Z");
    return (
      Number.isFinite(+date) &&
      date.toISOString().slice(0, 10) === value &&
      value >= "2000-01-01" &&
      value <= "2100-12-31"
    );
  }, "Choose a valid date.");
const page = z.coerce.number().int().min(1).max(10000).default(1);
const provider = z.string().cuid();
const limit = 20;
const active: Prisma.PhysiotherapistWhereInput = {
  isActive: true,
  verificationStatus: "VERIFIED",
  user: { accountStatus: "ACTIVE", role: "PHYSIOTHERAPIST" },
};
const providerInfo = { select: { id: true, displayName: true } };
const serviceInfo = { select: { name: true, visitType: true } };

function boundaries(date: string) {
  const start = homeStart(date, "00:00");
  return { start, end: new Date(+start + 86400000) };
}

export async function bookings(query: unknown) {
  const filters = z
    .object({
      page,
      date: day.optional(),
      provider: provider.optional(),
      status: z.nativeEnum(BookingStatus).optional(),
    })
    .strict()
    .parse(query);
  const times = filters.date && boundaries(filters.date);
  const where: Prisma.BookingWhereInput = {
    physiotherapistId: filters.provider,
    ...(filters.status === "ACCEPTED"
      ? {
          OR: [
            { status: "REQUESTED" },
            { status: "ACCEPTED", homeVisit: { status: "ASSIGNED" } },
          ],
        }
      : filters.status === "CONFIRMED"
        ? {
            OR: [
              { status: "CONFIRMED" },
              { status: "ACCEPTED", visitType: "CLINIC_VISIT" },
            ],
          }
        : { status: filters.status }),
    ...(times ? { scheduledStart: { gte: times.start, lt: times.end } } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      orderBy: [{ scheduledStart: "desc" }, { id: "desc" }],
      skip: (filters.page - 1) * limit,
      take: limit,
      select: {
        id: true,
        scheduledStart: true,
        scheduledEnd: true,
        durationMinutes: true,
        status: true,
        visitType: true,
        createdAt: true,
        physiotherapist: providerInfo,
        service: serviceInfo,
        homeVisit: { select: { status: true } },
        statusHistory: {
          orderBy: { createdAt: "asc" },
          take: 30,
          select: { toStatus: true, createdAt: true },
        },
      },
    }),
    prisma.booking.count({ where }),
  ]);
  return { items, total, page: filters.page, pages: Math.ceil(total / limit) };
}

export async function calls(query: unknown) {
  const input = z.object({ page }).strict().parse(query);
  const [items, total] = await Promise.all([
    prisma.introCall.findMany({
      select: {
        id: true,
        preferredAt: true,
        status: true,
        physiotherapist: providerInfo,
        service: serviceInfo,
      },
      skip: (input.page - 1) * limit,
      take: limit,
      orderBy: [{ preferredAt: "desc" }, { id: "desc" }],
    }),
    prisma.introCall.count(),
  ]);
  return { items, total, page: input.page, pages: Math.ceil(total / limit) };
}

export async function providers(query: unknown) {
  const input = z
    .object({ name: z.string().trim().max(100).default(""), page })
    .strict()
    .parse(query);
  const where = {
    ...active,
    displayName: { contains: input.name, mode: "insensitive" as const },
  };
  const [items, total] = await Promise.all([
    prisma.physiotherapist.findMany({
      where,
      ...providerInfo,
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: limit,
      skip: (input.page - 1) * limit,
    }),
    prisma.physiotherapist.count({ where }),
  ]);
  return { items, total, page: input.page, pages: Math.ceil(total / limit) };
}

export async function treatments(query: unknown) {
  const input = z
    .object({ page, type: z.enum(["HOME_VISIT", "CLINIC_VISIT"]).optional() })
    .strict()
    .parse(query);
  const where = { isActive: true, visitType: input.type };
  const [items, total] = await Promise.all([
    prisma.service.findMany({
      where,
      orderBy: [{ visitType: "asc" }, { name: "asc" }],
      skip: (input.page - 1) * limit,
      take: limit,
      select: {
        id: true,
        name: true,
        visitType: true,
        _count: {
          select: {
            physiotherapists: {
              where: { isActive: true, physiotherapist: active },
            },
          },
        },
      },
    }),
    prisma.service.count({ where }),
  ]);
  return { items, total, page: input.page, pages: Math.ceil(total / limit) };
}

export async function slots(query: unknown) {
  const input = z.object({ date: day, provider }).strict().parse(query);
  const clinician = await prisma.physiotherapist.findFirst({
    where: { id: input.provider, ...active },
    select: {
      id: true,
      displayName: true,
      clinic: { select: { isActive: true, address: true } },
      services: {
        where: { isActive: true, service: { isActive: true } },
        select: { service: serviceInfo },
      },
      serviceAreas: {
        where: { isActive: true },
        select: { name: true, city: true, postalCode: true },
      },
    },
  });
  if (!clinician)
    throw ApiError.notFound(
      "INACTIVE_PROVIDER",
      "Choose an active, approved physiotherapist.",
    );
  const { start, end } = boundaries(input.date);
  const [hours, reserved, calls] = await Promise.all([
    workingDay(input.date, clinician.id),
    prisma.booking.findMany({
      where: {
        physiotherapistId: clinician.id,
        status: { in: occupiedStatuses },
        scheduledStart: { lt: end },
        scheduledEnd: { gt: start },
      },
      orderBy: { scheduledStart: "asc" },
      select: {
        scheduledStart: true,
        scheduledEnd: true,
        visitType: true,
        status: true,
        homeVisit: { select: { status: true } },
      },
    }),
    prisma.introCall.findMany({
      where: {
        physiotherapistId: clinician.id,
        status: "CONFIRMED",
        preferredAt: { gte: start, lt: end },
      },
      select: { preferredAt: true },
    }),
  ]);
  const now = new Date();
  const services = clinician.services.map((row) => row.service);
  const clinic = !!(clinician.clinic?.isActive && clinician.clinic.address);
  function open(minutes: number, enabled: boolean) {
    const times: string[] = [];
    if (!enabled) return times;
    for (let tick = 0; tick + minutes <= 1440; tick += 15) {
      const from = new Date(+start + tick * 60000);
      const until = new Date(+from + minutes * 60000);
      if (
        from <= now ||
        indiaDay(until) !== input.date ||
        !fitsWorkingHours(
          tick,
          tick + minutes,
          hours.slots,
          hours.exceptions,
        ) ||
        calls.some(
          (c) => c.preferredAt < until && +c.preferredAt + 1800000 > +from,
        ) ||
        reserved.some(
          (row) => row.scheduledStart < until && row.scheduledEnd > from,
        )
      )
        continue;
      times.push(indiaTime(from));
    }
    return times;
  }
  const ready = {
    home:
      clinician.serviceAreas.length > 0 &&
      services.some((s) => s.visitType === "HOME_VISIT"),
    clinic: clinic && services.some((s) => s.visitType === "CLINIC_VISIT"),
  };
  return {
    provider: { id: clinician.id, displayName: clinician.displayName },
    date: input.date,
    hours: hours.slots.map(({ startTime, endTime }) => ({
      startTime,
      endTime,
    })),
    blocks: hours.exceptions.map(({ startTime, endTime }) => ({
      startTime,
      endTime,
    })),
    reserved: reserved.map(({ homeVisit, ...visit }) => ({
      ...visit,
      status: homeVisit?.status ?? visit.status,
    })),
    calls: calls.map((c) => ({
      scheduledStart: c.preferredAt,
      scheduledEnd: new Date(+c.preferredAt + 1800000),
    })),
    services,
    areas: clinician.serviceAreas,
    ready,
    home: open(45, ready.home),
    clinic: open(30, ready.clinic),
  };
}
