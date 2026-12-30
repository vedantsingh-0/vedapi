import type { Prisma } from "@prisma/client";
import { calendarDate } from "./india-time.js";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type {
  CreateAvailabilitySlotInput,
  UpdateAvailabilitySlotInput,
  ListAvailabilitySlotsQuery,
  CreateAvailabilityExceptionInput,
  UpdateAvailabilityExceptionInput,
  ListAvailabilityExceptionsQuery,
  CheckAvailabilityQuery,
  AvailabilitySlotIdParam,
  AvailabilityExceptionIdParam,
} from "../schemas/availability.js";

export interface AvailabilitySlotOutput {
  id: string;
  physiotherapistId: string;
  dayOfWeek:
    | "MONDAY"
    | "TUESDAY"
    | "WEDNESDAY"
    | "THURSDAY"
    | "FRIDAY"
    | "SATURDAY"
    | "SUNDAY";
  startTime: string;
  endTime: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AvailabilityExceptionOutput {
  id: string;
  physiotherapistId: string;
  date: Date;
  startTime: string | null;
  endTime: string | null;
  type: "LEAVE" | "HOLIDAY" | "BLOCKED" | "UNAVAILABLE";
  reason: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CheckAvailabilityResult {
  available: boolean;
  slots: AvailabilitySlotOutput[];
  exceptions: AvailabilityExceptionOutput[];
}

async function getPhysiotherapistIdFromUser(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<string> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only physiotherapists can manage their availability",
    );
  }

  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { userId: reqUser.sub },
    select: { id: true },
  });

  if (!physiotherapist) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist profile not found",
    );
  }

  return physiotherapist.id;
}

function parseTimeToMinutes(timeStr: string): number {
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + minutes;
}

function isTimeOverlap(
  start1: number,
  end1: number,
  start2: number,
  end2: number,
): boolean {
  return start1 < end2 && start2 < end1;
}

async function checkSlotOverlap(
  physiotherapistId: string,
  dayOfWeek: string,
  startTime: string,
  endTime: string,
  excludeId?: string,
): Promise<void> {
  const existingSlots = await prisma.availabilitySlot.findMany({
    where: {
      physiotherapistId,
      dayOfWeek: dayOfWeek as AvailabilitySlotOutput["dayOfWeek"],
      isActive: true,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  });

  const newStart = parseTimeToMinutes(startTime);
  const newEnd = parseTimeToMinutes(endTime);

  for (const slot of existingSlots) {
    const existingStart = parseTimeToMinutes(slot.startTime);
    const existingEnd = parseTimeToMinutes(slot.endTime);

    if (isTimeOverlap(newStart, newEnd, existingStart, existingEnd)) {
      throw ApiError.conflict(
        "OVERLAPPING_AVAILABILITY",
        `Overlapping availability slot exists for ${dayOfWeek} ${slot.startTime}-${slot.endTime}`,
      );
    }
  }
}

async function checkExceptionOverlap(
  physiotherapistId: string,
  date: Date,
  startTime: string | null,
  endTime: string | null,
  excludeId?: string,
): Promise<void> {
  const existingExceptions = await prisma.availabilityException.findMany({
    where: {
      physiotherapistId,
      date: { gte: date, lt: new Date(+date + 86_400_000) },
      isActive: true,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  });

  const newStart = startTime ? parseTimeToMinutes(startTime) : 0;
  const newEnd = endTime ? parseTimeToMinutes(endTime) : 24 * 60;

  for (const exc of existingExceptions) {
    const existingStart = exc.startTime ? parseTimeToMinutes(exc.startTime) : 0;
    const existingEnd = exc.endTime ? parseTimeToMinutes(exc.endTime) : 24 * 60;

    if (isTimeOverlap(newStart, newEnd, existingStart, existingEnd)) {
      throw ApiError.conflict(
        "OVERLAPPING_EXCEPTION",
        `Overlapping exception exists for this date: ${exc.startTime || "00:00"}-${exc.endTime || "23:59"}`,
      );
    }
  }
}

export async function listAvailabilitySlots(
  reqUser: { sub: string; role: string; clinicId: string | null },
  query: ListAvailabilitySlotsQuery,
): Promise<{
  slots: AvailabilitySlotOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const where: Prisma.AvailabilitySlotWhereInput = { physiotherapistId };

  if (query.dayOfWeek) {
    where.dayOfWeek = query.dayOfWeek;
  }

  if (query.isActive !== undefined) {
    where.isActive = query.isActive;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [slots, total] = await Promise.all([
    prisma.availabilitySlot.findMany({
      where,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      skip,
      take: limit,
    }),
    prisma.availabilitySlot.count({ where }),
  ]);

  return {
    slots,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function createAvailabilitySlot(
  reqUser: { sub: string; role: string; clinicId: string | null },
  input: CreateAvailabilitySlotInput,
): Promise<AvailabilitySlotOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  if (
    parseTimeToMinutes(input.startTime) >= parseTimeToMinutes(input.endTime)
  ) {
    throw ApiError.badRequest(
      "INVALID_TIME_RANGE",
      "End time must be after start time",
    );
  }

  await checkSlotOverlap(
    physiotherapistId,
    input.dayOfWeek,
    input.startTime,
    input.endTime,
  );

  const slot = await prisma.availabilitySlot.create({
    data: {
      physiotherapistId,
      dayOfWeek: input.dayOfWeek,
      startTime: input.startTime,
      endTime: input.endTime,
      isActive: input.isActive ?? true,
    },
  });

  return slot;
}

export async function updateAvailabilitySlot(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: AvailabilitySlotIdParam,
  input: UpdateAvailabilitySlotInput,
): Promise<AvailabilitySlotOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await prisma.availabilitySlot.findUnique({
    where: { id: params.id },
  });

  if (!existing) {
    throw ApiError.notFound(
      "AVAILABILITY_SLOT_NOT_FOUND",
      "Availability slot not found",
    );
  }

  if (existing.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot modify another physiotherapist's availability",
    );
  }

  const dayOfWeek = input.dayOfWeek ?? existing.dayOfWeek;
  const startTime = input.startTime ?? existing.startTime;
  const endTime = input.endTime ?? existing.endTime;

  if (parseTimeToMinutes(startTime) >= parseTimeToMinutes(endTime)) {
    throw ApiError.badRequest(
      "INVALID_TIME_RANGE",
      "End time must be after start time",
    );
  }

  await checkSlotOverlap(
    physiotherapistId,
    dayOfWeek,
    startTime,
    endTime,
    params.id,
  );

  const updated = await prisma.availabilitySlot.update({
    where: { id: params.id },
    data: {
      dayOfWeek: input.dayOfWeek,
      startTime: input.startTime,
      endTime: input.endTime,
      isActive: input.isActive,
    },
  });

  return updated;
}

export async function deleteAvailabilitySlot(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: AvailabilitySlotIdParam,
): Promise<void> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await prisma.availabilitySlot.findUnique({
    where: { id: params.id },
  });

  if (!existing) {
    throw ApiError.notFound(
      "AVAILABILITY_SLOT_NOT_FOUND",
      "Availability slot not found",
    );
  }

  if (existing.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot delete another physiotherapist's availability",
    );
  }

  await prisma.availabilitySlot.delete({ where: { id: params.id } });
}

export async function listAvailabilityExceptions(
  reqUser: { sub: string; role: string; clinicId: string | null },
  query: ListAvailabilityExceptionsQuery,
): Promise<{
  exceptions: AvailabilityExceptionOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const where: Prisma.AvailabilityExceptionWhereInput = { physiotherapistId };

  if (query.dateFrom || query.dateTo) {
    const date: Prisma.DateTimeFilter = {};
    where.date = date;
    if (query.dateFrom) date.gte = new Date(query.dateFrom);
    if (query.dateTo) date.lte = new Date(query.dateTo);
  }

  if (query.type) {
    where.type = query.type;
  }

  if (query.isActive !== undefined) {
    where.isActive = query.isActive;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [exceptions, total] = await Promise.all([
    prisma.availabilityException.findMany({
      where,
      orderBy: { date: "asc" },
      skip,
      take: limit,
    }),
    prisma.availabilityException.count({ where }),
  ]);

  return {
    exceptions,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function createAvailabilityException(
  reqUser: { sub: string; role: string; clinicId: string | null },
  input: CreateAvailabilityExceptionInput,
): Promise<AvailabilityExceptionOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const exceptionDate = calendarDate(input.date);

  if (
    input.startTime &&
    input.endTime &&
    parseTimeToMinutes(input.startTime) >= parseTimeToMinutes(input.endTime)
  ) {
    throw ApiError.badRequest(
      "INVALID_TIME_RANGE",
      "End time must be after start time",
    );
  }

  await checkExceptionOverlap(
    physiotherapistId,
    exceptionDate,
    input.startTime ?? null,
    input.endTime ?? null,
  );

  const exception = await prisma.availabilityException.create({
    data: {
      physiotherapistId,
      date: exceptionDate,
      startTime: input.startTime,
      endTime: input.endTime,
      type: input.type,
      reason: input.reason,
      isActive: input.isActive ?? true,
    },
  });

  return exception;
}

export async function updateAvailabilityException(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: AvailabilityExceptionIdParam,
  input: UpdateAvailabilityExceptionInput,
): Promise<AvailabilityExceptionOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await prisma.availabilityException.findUnique({
    where: { id: params.id },
  });

  if (!existing) {
    throw ApiError.notFound(
      "AVAILABILITY_EXCEPTION_NOT_FOUND",
      "Availability exception not found",
    );
  }

  if (existing.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot modify another physiotherapist's exception",
    );
  }

  const date = calendarDate(input.date ?? existing.date.toISOString());

  const startTime =
    input.startTime !== undefined ? input.startTime : existing.startTime;
  const endTime =
    input.endTime !== undefined ? input.endTime : existing.endTime;

  if (
    startTime &&
    endTime &&
    parseTimeToMinutes(startTime) >= parseTimeToMinutes(endTime)
  ) {
    throw ApiError.badRequest(
      "INVALID_TIME_RANGE",
      "End time must be after start time",
    );
  }

  await checkExceptionOverlap(
    physiotherapistId,
    date,
    startTime,
    endTime,
    params.id,
  );

  const updated = await prisma.availabilityException.update({
    where: { id: params.id },
    data: {
      date: input.date ? date : undefined,
      startTime: input.startTime,
      endTime: input.endTime,
      type: input.type,
      reason: input.reason,
      isActive: input.isActive,
    },
  });

  return updated;
}

export async function deleteAvailabilityException(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: AvailabilityExceptionIdParam,
): Promise<void> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await prisma.availabilityException.findUnique({
    where: { id: params.id },
  });

  if (!existing) {
    throw ApiError.notFound(
      "AVAILABILITY_EXCEPTION_NOT_FOUND",
      "Availability exception not found",
    );
  }

  if (existing.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot delete another physiotherapist's exception",
    );
  }

  await prisma.availabilityException.delete({ where: { id: params.id } });
}

export function getDayOfWeek(
  date: Date,
):
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY"
  | "SUNDAY" {
  const days = [
    "SUNDAY",
    "MONDAY",
    "TUESDAY",
    "WEDNESDAY",
    "THURSDAY",
    "FRIDAY",
    "SATURDAY",
  ] as const;
  return days[date.getUTCDay()];
}

export async function workingDay(
  date: string,
  physiotherapistId?: string,
  db: Pick<
    typeof prisma,
    "availabilitySlot" | "availabilityException"
  > = prisma,
) {
  const requestDate = calendarDate(date);
  const dayOfWeek = getDayOfWeek(requestDate);
  const slots = await db.availabilitySlot.findMany({
    where: {
      dayOfWeek,
      physiotherapistId,
      isActive: true,
    },
    include: {
      physiotherapist: {
        select: { id: true },
      },
    },
  });

  const exceptions = await db.availabilityException.findMany({
    where: {
      physiotherapistId,
      date: { gte: requestDate, lt: new Date(+requestDate + 86_400_000) },
      isActive: true,
    },
  });

  const slotOutputs: AvailabilitySlotOutput[] = slots.map((s) => ({
    ...s,
    dayOfWeek: s.dayOfWeek,
  }));

  const exceptionOutputs: AvailabilityExceptionOutput[] = exceptions.map(
    (e) => ({
      ...e,
      type: e.type,
    }),
  );

  return { slots: slotOutputs, exceptions: exceptionOutputs };
}

function blocksTime(
  start: number,
  end: number,
  exc: Pick<AvailabilityExceptionOutput, "startTime" | "endTime">,
) {
  return isTimeOverlap(
    start,
    end,
    exc.startTime ? parseTimeToMinutes(exc.startTime) : 0,
    exc.endTime ? parseTimeToMinutes(exc.endTime) : 24 * 60,
  );
}

export function fitsWorkingHours(
  start: number,
  end: number,
  slots: Pick<AvailabilitySlotOutput, "startTime" | "endTime">[],
  exceptions: Pick<AvailabilityExceptionOutput, "startTime" | "endTime">[],
) {
  return (
    slots.some(
      (slot) =>
        parseTimeToMinutes(slot.startTime) <= start &&
        parseTimeToMinutes(slot.endTime) >= end,
    ) && !exceptions.some((exc) => blocksTime(start, end, exc))
  );
}

export async function checkAvailability(
  query: CheckAvailabilityQuery,
  physiotherapistId?: string,
  db?: Parameters<typeof workingDay>[2],
): Promise<CheckAvailabilityResult> {
  const startMinutes = parseTimeToMinutes(query.startTime);
  const endMinutes = startMinutes + query.durationMinutes;
  if (endMinutes > 24 * 60) {
    throw ApiError.badRequest(
      "INVALID_DURATION",
      "Duration extends past midnight",
    );
  }
  const { slots, exceptions } = await workingDay(
    query.date,
    physiotherapistId,
    db,
  );
  const blocked = new Set(
    exceptions
      .filter((exc) => blocksTime(startMinutes, endMinutes, exc))
      .map((exc) => exc.physiotherapistId),
  );
  const availableSlots = slots.filter(
    (slot) =>
      !blocked.has(slot.physiotherapistId) &&
      fitsWorkingHours(startMinutes, endMinutes, [slot], []),
  );
  return {
    available: availableSlots.length > 0,
    slots: availableSlots,
    exceptions,
  };
}
