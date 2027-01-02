import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type { CreateSessionNoteInput } from "../schemas/booking.js";
import type { BookingStatus } from "@prisma/client";

async function ensureBookingNoteAccess(
  reqUser: { sub: string; role: string; clinicId: string | null },
  bookingId: string,
  requireWrite: boolean = false
): Promise<{ booking: { id: string; patientId: string; physiotherapistId: string; clinicId: string | null; status: BookingStatus } }> {
  const { sub: userId, role, clinicId: userClinicId } = reqUser;

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      patientId: true,
      physiotherapistId: true,
      clinicId: true,
      status: true,
      patient: { select: { userId: true } },
    },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  let authorized = false;

  if (role === "PATIENT") {
    // Patients can only read their own notes, not create
    if (requireWrite) {
      throw ApiError.forbidden("FORBIDDEN", "Patients cannot create session notes");
    }
    authorized = booking.patient?.userId === userId;
  } else if (role === "PHYSIOTHERAPIST") {
    const physiotherapist = await prisma.physiotherapist.findUnique({
      where: { userId },
      select: { id: true, clinicId: true },
    });
    if (!physiotherapist) {
      throw ApiError.notFound("PHYSIOTHERAPIST_NOT_FOUND", "Physiotherapist profile not found");
    }
    // Physiotherapist can access if assigned to booking
    authorized = physiotherapist.id === booking.physiotherapistId;
  } else if (role === "CLINIC_ADMIN" || role === "RECEPTIONIST") {
    if (!userClinicId) {
      throw ApiError.forbidden("FORBIDDEN", "User not associated with a clinic");
    }
    authorized = booking.clinicId === userClinicId;
  }

  if (!authorized) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot access this booking's session notes");
  }

  // For write operations, ensure booking is in a mutable state
  if (requireWrite) {
    const mutableStatuses: BookingStatus[] = ["REQUESTED", "ACCEPTED", "CONFIRMED", "COMPLETED"];
    if (!mutableStatuses.includes(booking.status)) {
      throw ApiError.badRequest(
        "INVALID_STATUS",
        `Cannot create session note for booking with status ${booking.status}`
      );
    }
  }

  return { booking };
}

export async function createSessionNote(
  bookingId: string,
  input: CreateSessionNoteInput,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  id: string;
  bookingId: string;
  authorUserId: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  createdAt: Date;
  updatedAt: Date;
}> {
  await ensureBookingNoteAccess(reqUser, bookingId, true);

  const note = await prisma.sessionNote.create({
    data: {
      bookingId,
      authorUserId: reqUser.sub,
      subjective: input.subjective,
      objective: input.objective,
      assessment: input.assessment,
      plan: input.plan,
    },
    select: {
      id: true,
      bookingId: true,
      authorUserId: true,
      subjective: true,
      objective: true,
      assessment: true,
      plan: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return note;
}

export async function getSessionNotesByBookingId(
  bookingId: string,
  query: { page: number; limit: number },
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  notes: Array<{
    id: string;
    bookingId: string;
    authorUserId: string;
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
    createdAt: Date;
    updatedAt: Date;
  }>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  await ensureBookingNoteAccess(reqUser, bookingId, false);

  const { page, limit } = query;
  const skip = (page - 1) * limit;

  const [notes, total] = await Promise.all([
    prisma.sessionNote.findMany({
      where: { bookingId },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      select: {
        id: true,
        bookingId: true,
        authorUserId: true,
        subjective: true,
        objective: true,
        assessment: true,
        plan: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.sessionNote.count({ where: { bookingId } }),
  ]);

  return {
    notes,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}
