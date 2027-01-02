import { guardVisit, lockProvider, requireWorkingDay } from "../../availability/services/holidays.js";
import { ensureCallFree } from "../../intro-call/schedule.js";
import { occupiedStatuses } from "./occupied.js";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type {
  CreateBookingInput,
  CancelBookingInput,
  RescheduleBookingInput,
  ListBookingsQuery,
  BookingIdParam,
} from "../schemas/booking.js";
import {
  homeStart,
  indiaDay,
  indiaTime,
} from "../../availability/services/india-time.js";
import { checkPhysiotherapistEligibility } from "../../home-visit/services/eligibility.js";
import { cancelHomeVisit } from "../../home-visit/services/home-visit.js";
import { checkAvailability } from "../../availability/services/availability.js";

export interface BookingOutput {
  id: string;
  patientId: string;
  physiotherapistId: string;
  serviceId: string;
  patientAddressId: string | null;
  clinicId: string | null;
  visitType: "HOME_VISIT" | "CLINIC_VISIT";
  scheduledStart: Date;
  scheduledEnd: Date;
  durationMinutes: number;
  status: string;
  patientNotes: string | null;
  bookingNotes: string | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  patient?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  };
  physiotherapist?: {
    id: string;
    displayName: string;
    user: {
      id: string;
      name: string;
      email: string | null;
      phone: string | null;
    };
  };
  service?: {
    id: string;
    name: string;
    visitType: "HOME_VISIT" | "CLINIC_VISIT";
  };
  patientAddress?: {
    id: string;
    label: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    postalCode: string;
  } | null;
  statusHistory?: BookingStatusHistoryOutput[];
}

export interface BookingStatusHistoryOutput {
  id: string;
  bookingId: string;
  fromStatus: string | null;
  toStatus: string;
  changedByUserId: string | null;
  note: string | null;
  createdAt: Date;
}

export interface PaginatedBookings {
  bookings: BookingOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
async function getPatientIdFromUser(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<string> {
  if (reqUser.role !== "PATIENT") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only patients can access this resource",
    );
  }

  const patient = await prisma.patient.findUnique({
    where: { userId: reqUser.sub },
    select: { id: true },
  });

  if (!patient) {
    throw ApiError.notFound("PATIENT_NOT_FOUND", "Patient profile not found");
  }

  return patient.id;
}

async function getPhysiotherapistIdFromUser(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<string> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only physiotherapists can access this resource",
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

// NOTE (Phase 2C A): the former `ensureBookingAccess` helper was removed — it
// was dead code (zero callers) and contained a PLATFORM_ADMIN bypass. The live
// booking-read authorization is consolidated in `validateBookingAccess` below.

async function validateBookingAccess(
  reqUser: { sub: string; role: string; clinicId: string | null },
  bookingId: string,
): Promise<{
  booking: {
    id: string;
    patientId: string;
    physiotherapistId: string;
    clinicId: string | null;
    patient: {
      id: string;
      userId: string | null;
    } | null;
    physiotherapist: {
      id: string;
      userId: string;
      clinicId: string | null;
    } | null;
  };
}> {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      patientId: true,
      physiotherapistId: true,
      clinicId: true,
      patient: { select: { id: true, userId: true } },
      physiotherapist: { select: { id: true, userId: true, clinicId: true } },
    },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  const { sub: userId, role, clinicId: userClinicId } = reqUser;

  if (role === "PATIENT") {
    if (booking.patient?.userId !== userId) {
      throw ApiError.forbidden(
        "FORBIDDEN",
        "Cannot access another patient's booking",
      );
    }
  } else if (role === "PHYSIOTHERAPIST") {
    if (booking.physiotherapist?.userId !== userId) {
      throw ApiError.forbidden(
        "FORBIDDEN",
        "Cannot access another physiotherapist's booking",
      );
    }
  } else if (role === "CLINIC_ADMIN" || role === "RECEPTIONIST") {
    if (!userClinicId || booking.clinicId !== userClinicId) {
      throw ApiError.forbidden("FORBIDDEN", "Booking not in your clinic");
    }
  } else {
    // No PLATFORM_ADMIN bypass (Phase 2C A): a booking carries patient PII
    // (identity + address), so only the patient-owner, the assigned
    // physiotherapist, or clinic staff of the booking's own clinic may read it.
    // There is no documented operational requirement for unrestricted
    // platform-admin booking reads.
    throw ApiError.forbidden("FORBIDDEN", "Insufficient permissions");
  }

  return { booking };
}

export async function validateBookingCreation(
  patientId: string,
  input: CreateBookingInput,
  db: Prisma.TransactionClient = prisma,
): Promise<{
  physiotherapist: { id: string; clinicId: string | null; isActive: boolean };
  service: { id: string; visitType: string; isActive: boolean };
  patientAddress: { id: string; patientId: string } | null;
}> {
  // Reject bookings for inactive/archived patients (server-side enforcement).
  const patient = await db.patient.findUnique({
    where: { id: patientId },
    select: { id: true, isActive: true, clinicId: true },
  });
  if (!patient) {
    throw ApiError.notFound("PATIENT_NOT_FOUND", "Patient not found");
  }
  if (!patient.isActive) {
    throw ApiError.badRequest(
      "PATIENT_INACTIVE",
      "Patient account is inactive/archived and cannot create bookings",
    );
  }

  // Validate physiotherapist exists and is active
  const physiotherapist = await db.physiotherapist.findUnique({
    where: { id: input.physiotherapistId },
    select: {
      id: true,
      clinicId: true,
      isActive: true,
      verificationStatus: true,
      clinic: { select: { isActive: true } },
      user: { select: { accountStatus: true } },
    },
  });

  if (!physiotherapist) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist not found",
    );
  }

  if (!physiotherapist.isActive) {
    throw ApiError.badRequest(
      "PHYSIOTHERAPIST_INACTIVE",
      "Physiotherapist is not active",
    );
  }

  if (
    input.visitType === "CLINIC_VISIT" &&
    (!physiotherapist.clinic?.isActive ||
      physiotherapist.verificationStatus !== "VERIFIED" ||
      physiotherapist.user.accountStatus !== "ACTIVE" ||
      (patient.clinicId && patient.clinicId !== physiotherapist.clinicId))
  ) {
    throw ApiError.badRequest(
      "CLINIC_UNAVAILABLE",
      "Choose a verified physiotherapist at an active clinic.",
    );
  }

  // Validate service exists and is active
  const service = await db.service.findUnique({
    where: { id: input.serviceId },
    select: { id: true, visitType: true, isActive: true },
  });

  if (!service) {
    throw ApiError.notFound("SERVICE_NOT_FOUND", "Service not found");
  }

  if (!service.isActive) {
    throw ApiError.badRequest("SERVICE_INACTIVE", "Service is not active");
  }

  // Validate visitType matches service
  if (service.visitType !== input.visitType) {
    throw ApiError.badRequest(
      "VISIT_TYPE_MISMATCH",
      `Service visit type (${service.visitType}) does not match requested visit type (${input.visitType})`,
    );
  }

  // Validate physiotherapist offers this service
  const physioService = await db.physiotherapistService.findUnique({
    where: {
      physiotherapistId_serviceId: {
        physiotherapistId: input.physiotherapistId,
        serviceId: input.serviceId,
      },
    },
  });

  if (!physioService || !physioService.isActive) {
    throw ApiError.badRequest(
      "SERVICE_NOT_OFFERED",
      "Physiotherapist does not offer this service",
    );
  }

  // Validate patient address for HOME_VISIT
  let patientAddress = null;
  if (input.visitType === "HOME_VISIT") {
    if (!input.patientAddressId) {
      throw ApiError.badRequest(
        "ADDRESS_REQUIRED",
        "Patient address is required for home visits",
      );
    }

    patientAddress = await db.patientAddress.findUnique({
      where: { id: input.patientAddressId },
      select: { id: true, patientId: true },
    });

    if (!patientAddress) {
      throw ApiError.notFound("ADDRESS_NOT_FOUND", "Patient address not found");
    }

    if (patientAddress.patientId !== patientId) {
      throw ApiError.forbidden(
        "FORBIDDEN",
        "Address does not belong to this patient",
      );
    }
  } else if (input.visitType === "CLINIC_VISIT" && input.patientAddressId) {
    throw ApiError.badRequest(
      "ADDRESS_NOT_ALLOWED",
      "Patient address should not be provided for clinic visits",
    );
  }

  return { physiotherapist, service, patientAddress };
}

async function checkBookingConflict(
  physiotherapistId: string,
  scheduledStart: Date,
  scheduledEnd: Date,
  excludeBookingId?: string,
): Promise<void> {
  await ensureCallFree(prisma, physiotherapistId, scheduledStart, scheduledEnd);
  const conflictingBooking = await prisma.booking.findFirst({
    where: {
      physiotherapistId,
      status: {
        in: occupiedStatuses,
      },
      scheduledStart: { lt: scheduledEnd },
      scheduledEnd: { gt: scheduledStart },
      ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
    },
  });

  if (conflictingBooking) {
    throw ApiError.conflict(
      "BOOKING_CONFLICT",
      "Physiotherapist has an overlapping booking",
    );
  }
}

function getBookingStatusHistoryOutput(
  history: Array<{
    id: string;
    bookingId: string;
    fromStatus: string | null;
    toStatus: string;
    changedByUserId: string | null;
    note: string | null;
    createdAt: Date;
  }>,
): BookingStatusHistoryOutput[] {
  return history.map((h) => ({
    ...h,
    fromStatus: h.fromStatus,
    toStatus: h.toStatus,
  }));
}

// ============================================
// IDEMPOTENCY HELPERS
// ============================================

const IDEMPOTENCY_TTL_HOURS = 24;

async function checkIdempotencyKey(
  key: string,
  userId: string,
): Promise<{
  bookingId: string | null;
  status: string;
  responseBody: Prisma.JsonValue;
} | null> {
  const record = await prisma.idempotencyKey.findUnique({
    where: {
      key_userId: { key, userId },
    },
  });

  if (!record) {
    return null;
  }

  // Check if expired
  if (record.expiresAt < new Date()) {
    // Clean up expired key
    await prisma.idempotencyKey.deleteMany({
      where: { id: record.id, expiresAt: { lt: new Date() } },
    });
    return null;
  }

  return {
    bookingId: record.bookingId,
    status: record.status,
    responseBody: record.responseBody,
  };
}

async function createIdempotencyKey(
  key: string,
  userId: string,
  requestBody: Prisma.InputJsonValue,
): Promise<void> {
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + IDEMPOTENCY_TTL_HOURS);

  const inserted = await prisma.idempotencyKey.createMany({
    skipDuplicates: true,
    data: {
      key,
      userId,
      requestBody,
      status: "pending",
      expiresAt,
    },
  });
  if (!inserted.count)
    throw ApiError.conflict(
      "IDEMPOTENCY_CONFLICT",
      "Request already submitted. Check your appointments before retrying.",
    );
}

async function completeIdempotencyKey(
  key: string,
  userId: string,
  bookingId: string,
  responseBody: BookingOutput,
): Promise<void> {
  await prisma.idempotencyKey.update({
    where: {
      key_userId: { key, userId },
    },
    data: {
      bookingId,
      responseBody: JSON.parse(JSON.stringify(responseBody)),
      status: "completed",
    },
  });
}

async function failIdempotencyKey(key: string, userId: string): Promise<void> {
  await prisma.idempotencyKey.update({
    where: {
      key_userId: { key, userId },
    },
    data: {
      status: "failed",
    },
  });
}

// ============================================
// PUBLIC FUNCTION STUBS
// ============================================

// Keep individual and repeat requests on the same booking and history lifecycle.
export async function insertBooking(
  tx: Prisma.TransactionClient,
  input: CreateBookingInput,
  patientId: string,
  userId: string,
  physiotherapist: { id: string; clinicId: string | null },
  scheduledStart: Date,
  scheduledEnd: Date,
) {
  const home = input.visitType === "HOME_VISIT";
  // Create the booking
  const booking = await tx.booking.create({
    data: {
      patientId,
      physiotherapistId: physiotherapist.id,
      serviceId: input.serviceId,
      patientAddressId: input.patientAddressId ?? null,
      clinicId: physiotherapist.clinicId,
      visitType: input.visitType,
      scheduledStart,
      scheduledEnd,
      durationMinutes: input.durationMinutes,
      status: home ? "ACCEPTED" : "REQUESTED",
      patientNotes: input.notes,
      bookingNotes: null,
      cancellationReason: null,
    },
  });

  // Create initial status history
  await tx.bookingStatusHistory.create({
    data: {
      bookingId: booking.id,
      fromStatus: null,
      toStatus: "REQUESTED",
      changedByUserId: userId,
      note: "Booking requested by patient",
    },
  });

  if (home) {
    // Match the existing assignment contract in one atomic transaction.
    // Only the therapist can move the visit to ACCEPTED and booking to CONFIRMED.
    const visit = await tx.homeVisit.create({
      data: {
        bookingId: booking.id,
        status: "ASSIGNED",
        assignedAt: new Date(),
      },
    });
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: visit.id,
        fromStatus: "REQUESTED",
        toStatus: "ASSIGNED",
        changedByUserId: userId,
      },
    });
    await tx.bookingStatusHistory.create({
      data: {
        bookingId: booking.id,
        fromStatus: "REQUESTED",
        toStatus: "ACCEPTED",
        changedByUserId: userId,
        note: "Awaiting therapist confirmation",
      },
    });
  }
  return booking;
}

export async function createBooking(
  input: CreateBookingInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
  idempotencyKey?: string,
): Promise<BookingOutput> {
  // Validate patient
  const patientId = await getPatientIdFromUser(reqUser);

  // IDEMPOTENCY CHECK - only for patients creating bookings
  if (idempotencyKey) {
    const existing = await checkIdempotencyKey(idempotencyKey, reqUser.sub);

    if (existing) {
      if (
        existing.status === "completed" &&
        existing.bookingId &&
        existing.responseBody
      ) {
        // Return cached successful response
        return existing.responseBody as unknown as BookingOutput;
      }

      if (existing.status === "pending") {
        // Concurrent request with same key - reject to prevent duplicate processing
        throw ApiError.conflict(
          "IDEMPOTENCY_CONFLICT",
          "Request with this idempotency key is already being processed",
        );
      }

      if (existing.status === "failed") {
        // Previous attempt failed, allow retry by deleting the failed record
        await prisma.idempotencyKey.deleteMany({
          where: {
            key: idempotencyKey,
            userId: reqUser.sub,
            status: "failed",
          },
        });
        // Continue with new request
      }
    }

    // Create new idempotency key record for this request
    await createIdempotencyKey(idempotencyKey, reqUser.sub, input);
  }

  try {
    // Parse date and time to create scheduledStart and scheduledEnd
    const scheduledStart = homeStart(input.date, input.startTime);
    const scheduledEnd = new Date(
      scheduledStart.getTime() + input.durationMinutes * 60_000,
    );

    // Validate the requested time is in the future
    if (scheduledStart <= new Date()) {
      throw ApiError.badRequest(
        "INVALID_DATE",
        "Booking date/time must be in the future",
      );
    }

    // Validate duration is reasonable (already validated by Zod, but double-check)
    if (input.durationMinutes < 15 || input.durationMinutes > 480) {
      throw ApiError.badRequest(
        "INVALID_DURATION",
        "Duration must be between 15 and 480 minutes",
      );
    }

    // Validate booking creation (physiotherapist, service, address, etc.)
    const { physiotherapist, service, patientAddress } =
      await validateBookingCreation(patientId, input);

    if (input.visitType === "HOME_VISIT" && patientAddress) {
      const match = await checkPhysiotherapistEligibility(
        physiotherapist.id,
        service.id,
        patientAddress.id,
        scheduledStart,
        input.durationMinutes,
      );
      if (!match.eligible) {
        throw ApiError.conflict(
          "NOT_AVAILABLE",
          "This therapist is no longer available for this visit. Search again.",
        );
      }
    } else {
      const availability = await checkAvailability(input, physiotherapist.id);
      if (!availability.available) {
        throw ApiError.conflict(
          "NOT_AVAILABLE",
          "Physiotherapist is not available at the requested time",
        );
      }
    }

    // Check for double-booking conflicts
    await checkBookingConflict(
      physiotherapist.id,
      scheduledStart,
      scheduledEnd,
    );

    // Create booking and initial status history in a transaction
    const result = await prisma.$transaction(async (tx) => {
      // Lock the therapist row before checking again. Two concurrent requests
      // must not both see the same free time and create competing bookings.
      await tx.$queryRaw`SELECT id FROM physiotherapists WHERE id = ${physiotherapist.id} FOR UPDATE`;
      await requireWorkingDay(tx, physiotherapist.id, scheduledStart);
      await ensureCallFree(
        tx,
        physiotherapist.id,
        scheduledStart,
        scheduledEnd,
      );
      // Double-check for conflicts within transaction (race condition protection)
      const conflict = await tx.booking.findFirst({
        where: {
          physiotherapistId: physiotherapist.id,
          status: {
            in: occupiedStatuses,
          },
          scheduledStart: { lt: scheduledEnd },
          scheduledEnd: { gt: scheduledStart },
        },
      });

      if (conflict) {
        throw ApiError.conflict(
          "BOOKING_CONFLICT",
          "Physiotherapist has an overlapping booking",
        );
      }

      return insertBooking(tx, input, patientId, reqUser.sub, physiotherapist, scheduledStart, scheduledEnd);
    });

    // Return the booking with relations
    const bookingWithRelations = await prisma.booking.findUnique({
      where: { id: result.id },
      include: {
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        physiotherapist: {
          select: {
            id: true,
            displayName: true,
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
              },
            },
          },
        },
        service: {
          select: {
            id: true,
            name: true,
            visitType: true,
          },
        },
        patientAddress: {
          select: {
            id: true,
            label: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        statusHistory: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!bookingWithRelations) {
      throw ApiError.internal(
        "BOOKING_NOT_FOUND",
        "Booking created but not found",
      );
    }

    const response = {
      ...bookingWithRelations,
      statusHistory: getBookingStatusHistoryOutput(
        bookingWithRelations.statusHistory,
      ),
    };

    // Complete idempotency key if provided
    if (idempotencyKey) {
      await completeIdempotencyKey(
        idempotencyKey,
        reqUser.sub,
        result.id,
        response,
      );
    }

    return response;
  } catch (error) {
    // Mark idempotency key as failed on error
    if (idempotencyKey) {
      await failIdempotencyKey(idempotencyKey, reqUser.sub);
    }
    throw error;
  }
}

export async function getPatientBookings(
  query: ListBookingsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PaginatedBookings> {
  const patientId = await getPatientIdFromUser(reqUser);

  const where: Prisma.BookingWhereInput = { patientId };

  if (query.status) {
    where.status = query.status;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [bookings, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: {
        clinic: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        physiotherapist: {
          select: {
            id: true,
            displayName: true,
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
              },
            },
          },
        },
        service: {
          select: {
            id: true,
            name: true,
            visitType: true,
          },
        },
        patientAddress: {
          select: {
            id: true,
            label: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        statusHistory: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { scheduledStart: "desc" },
      skip,
      take: limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return {
    bookings: bookings.map((b) => ({
      ...b,
      statusHistory: getBookingStatusHistoryOutput(b.statusHistory),
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getBookingById(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  await validateBookingAccess(reqUser, params.id);

  const bookingWithRelations = await prisma.booking.findUnique({
    where: { id: params.id },
    include: {
      patient: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
        },
      },
      physiotherapist: {
        select: {
          id: true,
          displayName: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
            },
          },
        },
      },
      service: {
        select: {
          id: true,
          name: true,
          visitType: true,
        },
      },
      patientAddress: {
        select: {
          id: true,
          label: true,
          addressLine1: true,
          addressLine2: true,
          city: true,
          state: true,
          postalCode: true,
        },
      },
      statusHistory: {
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!bookingWithRelations) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  return {
    ...bookingWithRelations,
    statusHistory: getBookingStatusHistoryOutput(
      bookingWithRelations.statusHistory,
    ),
  };
}

// Statuses from which a booking may still be cancelled or rescheduled.
// Terminal states (COMPLETED, CANCELLED, DECLINED, NO_SHOW, EXPIRED) are excluded.
const MUTABLE_BOOKING_STATUSES = [
  "REQUESTED",
  "ACCEPTED",
  "CONFIRMED",
  "RESCHEDULED",
] as const;

/**
 * REQUESTED/ACCEPTED/CONFIRMED -> CANCELLED
 *
 * Authorization (tenant-preserving, mirrors the rest of the booking service):
 *  - the patient who owns the booking, OR
 *  - the assigned physiotherapist, OR
 *  - clinic staff (CLINIC_ADMIN/RECEPTIONIST) of the booking's own clinic.
 * PLATFORM_ADMIN is NOT granted booking mutation (Phase 2C Stage A).
 *
 * The transition is transactional: status is re-checked inside the transaction
 * (race protection), the status is updated, and a BookingStatusHistory row is
 * written atomically. The cancellation reason is stored on the booking.
 */
export async function cancelBooking(
  params: BookingIdParam,
  input: CancelBookingInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      patientId: true,
      physiotherapistId: true,
      clinicId: true,
      status: true,
      homeVisit: { select: { id: true } },
      patient: { select: { userId: true } },
    },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  // Authorization: owner patient, assigned physiotherapist, or clinic staff.
  const { sub: userId, role, clinicId } = reqUser;
  let authorized = false;
  if (role === "PATIENT") {
    authorized = booking.patient?.userId === userId;
  } else if (role === "PHYSIOTHERAPIST") {
    const physio = await prisma.physiotherapist.findUnique({
      where: { userId },
      select: { id: true },
    });
    authorized = !!physio && physio.id === booking.physiotherapistId;
  } else if ((role === "CLINIC_ADMIN" || role === "RECEPTIONIST") && clinicId) {
    authorized = booking.clinicId === clinicId;
  }
  if (!authorized) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot cancel this booking");
  }

  if (
    !MUTABLE_BOOKING_STATUSES.includes(
      booking.status as (typeof MUTABLE_BOOKING_STATUSES)[number],
    )
  ) {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot cancel booking with status ${booking.status}`,
    );
  }

  if (booking.homeVisit) {
    await cancelHomeVisit(params.id, reqUser, input.reason);
    return getBookingById(params, reqUser);
  }

  await prisma.$transaction(async (tx) => {
    await lockProvider(tx, booking.physiotherapistId);
    const current = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true, physiotherapistId: true },
    });
    if (!current || current.physiotherapistId !== booking.physiotherapistId || current.status !== booking.status) {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot cancel",
      );
    }

    await tx.booking.update({
      where: { id: params.id },
      data: { status: "CANCELLED", cancellationReason: input.reason ?? null },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: booking.status,
        toStatus: "CANCELLED",
        changedByUserId: reqUser.sub,
        note: input.reason ?? "Booking cancelled",
      },
    });
  });

  return getBookingById(params, reqUser);
}

/**
 * Reschedule a REQUESTED/ACCEPTED/CONFIRMED booking to a new date/time.
 *
 * Authorization is identical to cancelBooking (owner patient, assigned
 * physiotherapist, or clinic staff of the booking's clinic). PLATFORM_ADMIN is
 * not granted booking mutation.
 *
 * The new slot is validated (future-dated, within physiotherapist availability,
 * no overlapping booking excluding this one). The update is transactional with
 * race-protection on status and a BookingStatusHistory row. If a new duration
 * is not supplied the existing duration is preserved.
 */
export async function rescheduleBooking(
  params: BookingIdParam,
  input: RescheduleBookingInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      patientId: true,
      physiotherapistId: true,
      clinicId: true,
      status: true,
      homeVisit: { select: { id: true } },
      durationMinutes: true,
      scheduledStart: true,
      scheduledEnd: true,
      patient: { select: { userId: true } },
    },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  // Authorization: owner patient, assigned physiotherapist, or clinic staff.
  const { sub: userId, role, clinicId } = reqUser;
  let authorized = false;
  if (role === "PATIENT") {
    authorized = booking.patient?.userId === userId;
  } else if (role === "PHYSIOTHERAPIST") {
    const physio = await prisma.physiotherapist.findUnique({
      where: { userId },
      select: { id: true },
    });
    authorized = !!physio && physio.id === booking.physiotherapistId;
  } else if ((role === "CLINIC_ADMIN" || role === "RECEPTIONIST") && clinicId) {
    authorized = booking.clinicId === clinicId;
  }
  if (!authorized) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot reschedule this booking");
  }

  if (
    !MUTABLE_BOOKING_STATUSES.includes(
      booking.status as (typeof MUTABLE_BOOKING_STATUSES)[number],
    )
  ) {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot reschedule booking with status ${booking.status}`,
    );
  }

  if (booking.homeVisit) {
    throw ApiError.badRequest(
      "HOME_VISIT_RESCHEDULE",
      "Cancel the existing home visit before requesting a new time.",
    );
  }

  const durationMinutes = input.durationMinutes ?? booking.durationMinutes;

  // Build the new scheduled window (same logic as createBooking).
  const scheduledStart = homeStart(input.date, input.startTime);
  const scheduledEnd = new Date(
    scheduledStart.getTime() + durationMinutes * 60_000,
  );

  if (scheduledStart <= new Date()) {
    throw ApiError.badRequest(
      "INVALID_DATE",
      "Booking date/time must be in the future",
    );
  }

  // Re-check availability and conflicts for the NEW slot (excluding this booking).
  const scheduledDate = indiaDay(scheduledStart);
  const scheduledTime = indiaTime(scheduledStart);
  const availabilityCheck = await checkAvailability(
    {
      date: scheduledDate,
      startTime: scheduledTime,
      durationMinutes,
    },
    booking.physiotherapistId,
  );
  if (!availabilityCheck.available) {
    throw ApiError.conflict(
      "NOT_AVAILABLE",
      "Physiotherapist is not available at the requested time",
    );
  }
  await checkBookingConflict(
    booking.physiotherapistId,
    scheduledStart,
    scheduledEnd,
    params.id,
  );

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM physiotherapists WHERE id = ${booking.physiotherapistId} FOR UPDATE`;
      await requireWorkingDay(tx, booking.physiotherapistId, scheduledStart);
    await ensureCallFree(
      tx,
      booking.physiotherapistId,
      scheduledStart,
      scheduledEnd,
    );
    const overlap = await tx.booking.findFirst({
      where: {
        id: { not: params.id },
        physiotherapistId: booking.physiotherapistId,
        status: { in: occupiedStatuses },
        scheduledStart: { lt: scheduledEnd },
        scheduledEnd: { gt: scheduledStart },
      },
      select: { id: true },
    });
    if (overlap)
      throw ApiError.conflict(
        "BOOKING_CONFLICT",
        "This slot has just been booked.",
      );
    const current = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true, physiotherapistId: true },
    });
    if (!current || current.physiotherapistId !== booking.physiotherapistId || current.status !== booking.status) {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot reschedule",
      );
    }

    await tx.booking.update({
      where: { id: params.id },
      data: {
        scheduledStart,
        scheduledEnd,
        durationMinutes,
        status: "RESCHEDULED",
      },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: booking.status,
        toStatus: "RESCHEDULED",
        changedByUserId: reqUser.sub,
        note: input.reason ?? `Rescheduled to ${scheduledStart.toISOString()}`,
      },
    });
  });

  return getBookingById(params, reqUser);
}

export async function getPhysiotherapistRequests(
  query: ListBookingsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PaginatedBookings> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const where: Prisma.BookingWhereInput = {
    physiotherapistId,
    status: "REQUESTED",
  };

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [bookings, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: {
        clinic: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        physiotherapist: {
          select: {
            id: true,
            displayName: true,
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
              },
            },
          },
        },
        service: {
          select: {
            id: true,
            name: true,
            visitType: true,
          },
        },
        patientAddress: {
          select: {
            id: true,
            label: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        statusHistory: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { scheduledStart: "asc" },
      skip,
      take: limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return {
    bookings: bookings.map((b) => ({
      ...b,
      statusHistory: getBookingStatusHistoryOutput(b.statusHistory),
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getPhysiotherapistAssignedBookings(
  query: ListBookingsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PaginatedBookings> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const where: Prisma.BookingWhereInput = {
    physiotherapistId,
    status: {
      in: ["ACCEPTED", "CONFIRMED", "COMPLETED", "NO_SHOW", "RESCHEDULED"],
    },
  };

  if (query.status) {
    where.status = query.status;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [bookings, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: {
        clinic: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        physiotherapist: {
          select: {
            id: true,
            displayName: true,
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
              },
            },
          },
        },
        service: {
          select: {
            id: true,
            name: true,
            visitType: true,
          },
        },
        patientAddress: {
          select: {
            id: true,
            label: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        statusHistory: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { scheduledStart: "asc" },
      skip,
      take: limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return {
    bookings: bookings.map((b) => ({
      ...b,
      statusHistory: getBookingStatusHistoryOutput(b.statusHistory),
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function acceptBooking(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  // Only physiotherapists can accept bookings
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // Fetch the booking with necessary details
  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      physiotherapistId: true,
      status: true,
      scheduledStart: true,
      scheduledEnd: true,
      durationMinutes: true,
    },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  // Verify the booking belongs to this physiotherapist
  if (booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot accept another physiotherapist's booking",
    );
  }

  // Verify booking is in REQUESTED status
  if (booking.status !== "REQUESTED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot accept booking with status ${booking.status}. Only REQUESTED bookings can be accepted.`,
    );
  }

  // Re-check availability using existing availability module
  const scheduledDate = indiaDay(booking.scheduledStart);
  const scheduledTime = indiaTime(booking.scheduledStart);
  const availabilityCheck = await checkAvailability(
    {
      date: scheduledDate,
      startTime: scheduledTime,
      durationMinutes: booking.durationMinutes,
    },
    physiotherapistId,
  );

  if (!availabilityCheck.available) {
    throw ApiError.conflict(
      "NOT_AVAILABLE",
      "Physiotherapist is no longer available at the requested time",
    );
  }

  // Re-check for double-booking conflicts (exclude this booking so it does not
  // conflict with itself; other overlapping bookings are still detected)
  await checkBookingConflict(
    physiotherapistId,
    booking.scheduledStart,
    booking.scheduledEnd,
    params.id,
  );

  // Perform acceptance in a transaction
  await prisma.$transaction(async (tx) => {
    await guardVisit(tx, params.id, physiotherapistId);
    // Double-check status hasn't changed (race condition protection)
    const currentBooking = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "REQUESTED") {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot accept",
      );
    }

    // Update booking status to ACCEPTED
    const booking = await tx.booking.update({
      where: { id: params.id },
      data: {
        status: "ACCEPTED",
      },
    });

    // Create status history record
    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: "REQUESTED",
        toStatus: "ACCEPTED",
        changedByUserId: reqUser.sub,
        note: "Booking accepted by physiotherapist",
      },
    });

    return booking;
  });

  // Return the booking with relations
  return getBookingById(params, reqUser);
}

/**
 * REQUESTED → EXPIRED
 * Can be called by a background job or admin to expire stale booking requests.
 * Only platform admin or the system can expire bookings.
 */
export async function expireBooking(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  if (reqUser.role !== "PLATFORM_ADMIN") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only platform admin can expire bookings",
    );
  }

  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: { id: true, status: true },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  if (booking.status !== "REQUESTED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot expire booking with status ${booking.status}. Only REQUESTED bookings can be expired.`,
    );
  }

  await prisma.$transaction(async (tx) => {
    const currentBooking = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "REQUESTED") {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot expire",
      );
    }

    await tx.booking.update({
      where: { id: params.id },
      data: { status: "EXPIRED" },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: "REQUESTED",
        toStatus: "EXPIRED",
        changedByUserId: reqUser.sub,
        note: "Booking expired (automated or admin action)",
      },
    });
  });

  return getBookingById(params, reqUser);
}

/**
 * ACCEPTED → CONFIRMED
 * Physiotherapist confirms the booking (e.g., after verifying patient details).
 */
export async function confirmBooking(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: { id: true, physiotherapistId: true, status: true },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  if (booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot confirm another physiotherapist's booking",
    );
  }

  if (booking.status !== "ACCEPTED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot confirm booking with status ${booking.status}. Only ACCEPTED bookings can be confirmed.`,
    );
  }

  await prisma.$transaction(async (tx) => {
    const currentBooking = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "ACCEPTED") {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot confirm",
      );
    }

    await tx.booking.update({
      where: { id: params.id },
      data: { status: "CONFIRMED" },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: "ACCEPTED",
        toStatus: "CONFIRMED",
        changedByUserId: reqUser.sub,
        note: "Booking confirmed by physiotherapist",
      },
    });
  });

  return getBookingById(params, reqUser);
}

/**
 * CONFIRMED → NO_SHOW
 * Physiotherapist marks patient as no-show.
 */
export async function markNoShow(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: { id: true, physiotherapistId: true, status: true },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  if (booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot mark no-show for another physiotherapist's booking",
    );
  }

  if (booking.status !== "CONFIRMED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot mark no-show for booking with status ${booking.status}. Only CONFIRMED bookings can be marked as NO_SHOW.`,
    );
  }

  await prisma.$transaction(async (tx) => {
    const currentBooking = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "CONFIRMED") {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot mark no-show",
      );
    }

    await tx.booking.update({
      where: { id: params.id },
      data: { status: "NO_SHOW" },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: "CONFIRMED",
        toStatus: "NO_SHOW",
        changedByUserId: reqUser.sub,
        note: "Patient did not show up for appointment",
      },
    });
  });

  return getBookingById(params, reqUser);
}

/**
 * CONFIRMED → COMPLETED
 * Physiotherapist marks booking as completed after the session.
 */
export async function completeBooking(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: { id: true, physiotherapistId: true, status: true },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  if (booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot complete another physiotherapist's booking",
    );
  }

  if (booking.status !== "CONFIRMED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot complete booking with status ${booking.status}. Only CONFIRMED bookings can be completed.`,
    );
  }

  await prisma.$transaction(async (tx) => {
    const currentBooking = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "CONFIRMED") {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot complete",
      );
    }

    await tx.booking.update({
      where: { id: params.id },
      data: { status: "COMPLETED" },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: "CONFIRMED",
        toStatus: "COMPLETED",
        changedByUserId: reqUser.sub,
        note: "Booking completed by physiotherapist",
      },
    });
  });

  return getBookingById(params, reqUser);
}

export async function declineBooking(
  params: BookingIdParam,
  input: { reason?: string | null },
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<BookingOutput> {
  // Only physiotherapists can decline bookings
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // Fetch the booking
  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      physiotherapistId: true,
      status: true,
    },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  // Verify the booking belongs to this physiotherapist
  if (booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot decline another physiotherapist's booking",
    );
  }

  // Verify booking is in REQUESTED status
  if (booking.status !== "REQUESTED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot decline booking with status ${booking.status}. Only REQUESTED bookings can be declined.`,
    );
  }

  // Perform decline in a transaction
  await prisma.$transaction(async (tx) => {
    await guardVisit(tx, params.id, physiotherapistId);
    // Double-check status hasn't changed (race condition protection)
    const currentBooking = await tx.booking.findUnique({
      where: { id: params.id },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "REQUESTED") {
      throw ApiError.conflict(
        "STATUS_CHANGED",
        "Booking status has changed, cannot decline",
      );
    }

    // Update booking status to DECLINED
    await tx.booking.update({
      where: { id: params.id },
      data: {
        status: "DECLINED",
      },
    });

    // Create status history record
    await tx.bookingStatusHistory.create({
      data: {
        bookingId: params.id,
        fromStatus: "REQUESTED",
        toStatus: "DECLINED",
        changedByUserId: reqUser.sub,
        note: input.reason ?? "Booking declined by physiotherapist",
      },
    });
  });

  // Return the booking with relations
  return getBookingById(params, reqUser);
}
