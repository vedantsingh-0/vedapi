import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { repeatOpenings } from "../../availability/services/discovery.js";
import { homeStart, indiaDay } from "../../availability/services/india-time.js";
import { checkServiceAreaMatch } from "../../home-visit/services/eligibility.js";
import { insertBooking, validateBookingCreation } from "./booking.js";

const dayMs = 86400000;
export const rebookSchema = z.object({
  params: z.object({ id: z.string().cuid() }),
  body: z
    .object({
      slots: z
        .array(
          z
            .object({
              date: z.iso.date(),
              startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
            })
            .strict(),
        )
        .min(1)
        .max(20),
    })
    .strict(),
});
type Slots = z.infer<typeof rebookSchema>["body"]["slots"];

export function planStarts(slots: Slots) {
  const starts = slots.map(({ date, startTime }) => homeStart(date, startTime));
  const days = slots.map(({ date }) => Date.parse(date) / dayMs);
  const gap = days[1] - days[0];
  if (
    !slots.length ||
    slots.length > 20 ||
    (slots.length > 1 && gap !== 1 && gap !== 2) ||
    slots.some(
      ({ date }, i) =>
        !Number.isFinite(+starts[i]) ||
        indiaDay(starts[i]) !== date ||
        (i > 0 && days[i] - days[i - 1] !== gap),
    )
  ) {
    throw ApiError.badRequest(
      "INVALID_PLAN",
      "Choose up to 20 visits on consecutive or alternate days.",
    );
  }
  return starts;
}

async function sourceBooking(
  db: Prisma.TransactionClient,
  userId: string,
  id: string,
) {
  const booking = await db.booking.findFirst({
    where: { id, patient: { userId, isActive: true } },
    select: {
      patientId: true,
      physiotherapistId: true,
      visitType: true,
      serviceId: true,
      patientAddressId: true,
      clinicId: true,
      durationMinutes: true,
      status: true,
      scheduledStart: true,
    },
  });
  if (!booking)
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Appointment not found.");
  // A completed visit is final even if it ended before its scheduled start.
  const pastClosure =
    ["CANCELLED", "NO_SHOW", "DECLINED", "EXPIRED"].includes(booking.status) &&
    booking.scheduledStart < new Date();
  if (booking.status !== "COMPLETED" && !pastClosure) {
    throw ApiError.badRequest(
      "NOT_PAST",
      "Choose a completed visit or a closed past appointment to rebook.",
    );
  }
  return booking;
}

async function review(
  db: Prisma.TransactionClient,
  source: Awaited<ReturnType<typeof sourceBooking>>,
  slots: Slots,
) {
  const starts = planStarts(slots);
  const {
    patientId,
    physiotherapistId,
    serviceId,
    visitType,
    durationMinutes,
    patientAddressId,
  } = source;
  const input = {
    physiotherapistId,
    serviceId,
    visitType,
    durationMinutes,
    patientAddressId,
    ...slots[0],
  };
  if (
    durationMinutes < 15 ||
    durationMinutes > 480 ||
    (visitType === "HOME_VISIT" && !patientAddressId)
  ) {
    throw ApiError.badRequest(
      "REBOOK_UNAVAILABLE",
      "The original visit details are no longer available. Book a new visit.",
    );
  }
  const { physiotherapist } = await validateBookingCreation(
    patientId,
    input,
    db,
  );
  if (
    visitType === "CLINIC_VISIT" &&
    physiotherapist.clinicId !== source.clinicId
  ) {
    throw ApiError.conflict(
      "CLINIC_CHANGED",
      "The clinic has changed. Book a new visit to review the address.",
    );
  }
  if (
    patientAddressId &&
    !(await checkServiceAreaMatch(patientAddressId, physiotherapistId, db))
      .match
  ) {
    throw ApiError.conflict(
      "OUTSIDE_AREA",
      "This physiotherapist no longer covers that address.",
    );
  }
  if (
    visitType === "HOME_VISIT" &&
    !(await db.physiotherapist.findFirst({
      where: {
        id: physiotherapistId,
        verificationStatus: "VERIFIED",
        user: { accountStatus: "ACTIVE" },
      },
      select: { id: true },
    }))
  )
    throw ApiError.conflict(
      "NOT_AVAILABLE",
      "This physiotherapist is unavailable.",
    );
  const availability = await repeatOpenings(
    db,
    physiotherapistId,
    patientId,
    starts,
    durationMinutes,
  );
  return { input, physiotherapist, starts, availability };
}

export async function previewRebook(userId: string, id: string, slots: Slots) {
  const source = await sourceBooking(prisma, userId, id);
  return (await review(prisma, source, slots)).availability;
}

export async function submitRebook(
  userId: string,
  id: string,
  slots: Slots,
  requestId: string,
) {
  const key = "rebook:" + createHash("sha256").update(requestId).digest("hex");
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ id, slots }))
    .digest("hex");
  return prisma.$transaction(
    async (tx) => {
      const source = await sourceBooking(tx, userId, id);
      // Use the same clinician lock as a single booking; serialize patient plans too.
      await tx.$queryRaw`SELECT id FROM physiotherapists WHERE id = ${source.physiotherapistId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM patients WHERE id = ${source.patientId} FOR UPDATE`;
      const existing = await tx.idempotencyKey.findUnique({
        where: { key_userId: { key, userId } },
      });
      if (existing) {
        if (
          existing.requestBody !== fingerprint ||
          existing.status !== "completed" ||
          !existing.responseBody
        )
          throw ApiError.conflict(
            "IDEMPOTENCY_CONFLICT",
            "This request key was used for a different plan.",
          );
        return existing.responseBody;
      }
      const { input, physiotherapist, starts, availability } = await review(
        tx,
        source,
        slots,
      );
      const unavailable = slots.filter((_, i) => !availability[i].available);
      if (unavailable.length) {
        throw ApiError.conflict(
          "SLOTS_UNAVAILABLE",
          "Some times are no longer available. No visits were booked.",
          unavailable,
        );
      }
      const bookingIds: string[] = [];
      for (const [i, scheduledStart] of starts.entries()) {
        const scheduledEnd = new Date(
          +scheduledStart + input.durationMinutes * 60000,
        );
        const booking = await insertBooking(
          tx,
          { ...input, ...slots[i] },
          source.patientId,
          userId,
          physiotherapist,
          scheduledStart,
          scheduledEnd,
        );
        bookingIds.push(booking.id);
      }
      const response = { bookingIds };
      await tx.idempotencyKey.create({
        data: {
          key,
          userId,
          requestBody: fingerprint,
          responseBody: response,
          bookingId: bookingIds[0],
          status: "completed",
          expiresAt: new Date(Date.now() + dayMs),
        },
      });
      return response;
    },
    { timeout: 15000 },
  );
}
