import type { Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import { lockProvider, onHoliday } from "../availability/services/holidays.js";
import { openingsFor } from "../availability/services/discovery.js";
import { occupiedStatuses } from "../booking/services/occupied.js";
import { matchArea } from "../home-visit/services/eligibility.js";

const changed = () =>
  ApiError.conflict(
    "ASSIGNMENT_CHANGED",
    "The visit or holiday changed. Refresh the dashboard.",
  );
async function affected(
  db: Prisma.TransactionClient,
  id: string,
  holidayId: string,
) {
  const booking = await db.booking.findFirst({
    where: {
      id,
      status: { in: occupiedStatuses },
      scheduledStart: { gt: new Date() },
      patient: { isActive: true, user: { accountStatus: "ACTIVE" } },
      service: { isActive: true },
    },
    select: {
      id: true,
      physiotherapistId: true,
      scheduledStart: true,
      status: true,
      clinicId: true,
      visitType: true,
      serviceId: true,
      durationMinutes: true,
      patientAddress: true,
      patient: { select: { clinicId: true } },
      homeVisit: { select: { id: true, status: true, sessionStartAt: true } },
      _count: { select: { sessionNotes: true } },
    },
  });
  if (
    !booking ||
    booking._count.sessionNotes ||
    (booking.visitType === "HOME_VISIT" &&
      (!booking.patientAddress ||
        !booking.homeVisit ||
        booking.homeVisit.sessionStartAt ||
        !["ASSIGNED", "ACCEPTED"].includes(booking.homeVisit.status))) ||
    (booking.visitType === "CLINIC_VISIT" &&
      (!booking.clinicId || booking.homeVisit))
  )
    throw changed();
  const holiday = await onHoliday(
    db,
    booking.physiotherapistId,
    booking.scheduledStart,
  );
  if (holiday?.id !== holidayId) throw changed();
  return booking;
}

async function choices(
  db: Prisma.TransactionClient,
  b: Awaited<ReturnType<typeof affected>>,
  id?: string,
) {
  const clinic = b.visitType === "CLINIC_VISIT";
  const providers = await db.physiotherapist.findMany({
    where: {
      id: id ?? { not: b.physiotherapistId },
      isActive: true,
      verificationStatus: "VERIFIED",
      user: { accountStatus: "ACTIVE", role: "PHYSIOTHERAPIST" },
      services: { some: { serviceId: b.serviceId, isActive: true } },
      ...(clinic ? { clinicId: b.clinicId, clinic: { isActive: true } } : {}),
    },
    select: {
      id: true,
      displayName: true,
      clinicId: true,
      serviceAreas: { where: { isActive: true } },
    },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
  });
  const possible = providers.filter(
    (p) =>
      p.id !== b.physiotherapistId &&
      (clinic
        ? !b.patient.clinicId || b.patient.clinicId === p.clinicId
        : matchArea(b.patientAddress!, p.serviceAreas).match),
  );
  const slots = await openingsFor(
    possible.map((p) => p.id),
    b.scheduledStart,
    b.durationMinutes,
    false,
    db,
  );
  return possible.filter((p) => slots.get(p.id)?.available);
}

export async function replacements(id: string, holidayId: string) {
  const b = await affected(prisma, id, holidayId);
  return (await choices(prisma, b)).map(({ id, displayName }) => ({
    id,
    displayName,
  }));
}

export async function replace(
  id: string,
  holidayId: string,
  providerId: string,
  admin: string,
) {
  return prisma.$transaction(async (tx) => {
    const initial = await affected(tx, id, holidayId);
    for (const pid of [
      ...new Set([initial.physiotherapistId, providerId]),
    ].sort())
      await lockProvider(tx, pid);
    const b = await affected(tx, id, holidayId);
    if (
      b.physiotherapistId !== initial.physiotherapistId ||
      +b.scheduledStart !== +initial.scheduledStart
    )
      throw changed();
    const [replacement] = await choices(tx, b, providerId);
    if (!replacement)
      throw ApiError.conflict(
        "NOT_AVAILABLE",
        "This physiotherapist is no longer available. Check again.",
      );
    const status = b.homeVisit ? "ACCEPTED" : "REQUESTED";
    const note =
      "Holiday reassignment: " + b.physiotherapistId + " → " + providerId;
    if (b.homeVisit) {
      const visit = await tx.homeVisit.updateMany({
        where: {
          id: b.homeVisit.id,
          status: b.homeVisit.status,
          sessionStartAt: null,
        },
        data: {
          status: "ASSIGNED",
          assignedAt: new Date(),
          acceptedAt: null,
          assignmentNotes: null,
          travelDistanceKm: null,
          travelDurationMinutes: null,
          travelBufferMinutes: null,
          originLatitude: null,
          originLongitude: null,
          destinationLatitude: null,
          destinationLongitude: null,
        },
      });
      if (!visit.count) throw changed();
      await tx.homeVisitStatusHistory.create({
        data: {
          homeVisitId: b.homeVisit.id,
          fromStatus: b.homeVisit.status,
          toStatus: "ASSIGNED",
          changedByUserId: admin,
          note,
        },
      });
    }
    const result = await tx.booking.updateMany({
      where: {
        id,
        physiotherapistId: b.physiotherapistId,
        status: b.status,
        scheduledStart: b.scheduledStart,
        durationMinutes: b.durationMinutes,
      },
      data: {
        physiotherapistId: providerId,
        clinicId: replacement.clinicId,
        status,
      },
    });
    if (!result.count) throw changed();
    await tx.bookingStatusHistory.create({
      data: {
        bookingId: id,
        fromStatus: b.status,
        toStatus: status,
        changedByUserId: admin,
        note,
      },
    });
    return {
      bookingId: id,
      physiotherapistId: providerId,
      awaitingAcceptance: true,
    };
  });
}
