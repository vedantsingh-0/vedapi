import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import {
  CreateBookingInput,
  CancelBookingInput,
  RescheduleBookingInput,
  ListBookingsQuery,
  BookingIdParam,
} from "../schemas/booking.js";
import { checkAvailability } from "@/modules/availability/services/availability.js";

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
      email: string;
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
async function getPatientIdFromUser(
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<string> {
  if (reqUser.role !== "PATIENT") {
    throw ApiError.forbidden("FORBIDDEN", "Only patients can access this resource");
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

async function getPhysiotherapistIdFromUser(
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<string> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden("FORBIDDEN", "Only physiotherapists can access this resource");
  }

  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { userId: reqUser.sub },
    select: { id: true },
  });

  if (!physiotherapist) {
    throw ApiError.notFound("PHYSIOTHERAPIST_NOT_FOUND", "Physiotherapist profile not found");
  }

  return physiotherapist.id;
}

function parseTimeToMinutes(timeStr: string): number {
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + minutes;
}

function isTimeOverlap(start1: number, end1: number, start2: number, end2: number): boolean {
  return start1 < end2 && start2 < end1;
}

async function validateBookingCreation(
  patientId: string,
  input: CreateBookingInput
): Promise<{
  physiotherapist: { id: string; clinicId: string | null; isActive: boolean };
  service: { id: string; visitType: string; isActive: boolean };
  patientAddress: { id: string; patientId: string } | null;
}> {
  // Validate physiotherapist exists and is active
  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { id: input.physiotherapistId },
    select: { id: true, clinicId: true, isActive: true },
  });

  if (!physiotherapist) {
    throw ApiError.notFound("PHYSIOTHERAPIST_NOT_FOUND", "Physiotherapist not found");
  }

  if (!physiotherapist.isActive) {
    throw ApiError.badRequest("PHYSIOTHERAPIST_INACTIVE", "Physiotherapist is not active");
  }

  // Validate service exists and is active
  const service = await prisma.service.findUnique({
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
      `Service visit type (${service.visitType}) does not match requested visit type (${input.visitType})`
    );
  }

  // Validate physiotherapist offers this service
  const physioService = await prisma.physiotherapistService.findUnique({
    where: {
      physiotherapistId_serviceId: {
        physiotherapistId: input.physiotherapistId,
        serviceId: input.serviceId,
      },
    },
  });

  if (!physioService || !physioService.isActive) {
    throw ApiError.badRequest("SERVICE_NOT_OFFERED", "Physiotherapist does not offer this service");
  }

  // Validate patient address for HOME_VISIT
  let patientAddress = null;
  if (input.visitType === "HOME_VISIT") {
    if (!input.patientAddressId) {
      throw ApiError.badRequest("ADDRESS_REQUIRED", "Patient address is required for home visits");
    }

    patientAddress = await prisma.patientAddress.findUnique({
      where: { id: input.patientAddressId },
      select: { id: true, patientId: true },
    });

    if (!patientAddress) {
      throw ApiError.notFound("ADDRESS_NOT_FOUND", "Patient address not found");
    }

    if (patientAddress.patientId !== patientId) {
      throw ApiError.forbidden("FORBIDDEN", "Address does not belong to this patient");
    }
  } else if (input.visitType === "CLINIC_VISIT" && input.patientAddressId) {
    throw ApiError.badRequest("ADDRESS_NOT_ALLOWED", "Patient address should not be provided for clinic visits");
  }

  return { physiotherapist, service, patientAddress };
}

async function checkBookingConflict(
  physiotherapistId: string,
  scheduledStart: Date,
  scheduledEnd: Date,
  excludeBookingId?: string
): Promise<void> {
  const conflictingBooking = await prisma.booking.findFirst({
    where: {
      physiotherapistId,
      status: {
        in: ["REQUESTED", "ACCEPTED", "CONFIRMED"],
      },
      scheduledStart: { lt: scheduledEnd },
      scheduledEnd: { gt: scheduledStart },
      ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
    },
  });

  if (conflictingBooking) {
    throw ApiError.conflict("BOOKING_CONFLICT", "Physiotherapist has an overlapping booking");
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
  }>
): BookingStatusHistoryOutput[] {
  return history.map((h) => ({
    ...h,
    fromStatus: h.fromStatus,
    toStatus: h.toStatus,
  }));
}

async function recordStatusHistory(
  bookingId: string,
  fromStatus: string | null,
  toStatus: string,
  changedByUserId: string | null,
  note: string | null
): Promise<void> {
  await prisma.bookingStatusHistory.create({
    data: {
      bookingId,
      fromStatus: fromStatus as any,
      toStatus: toStatus as any,
      changedByUserId,
      note,
    },
  });
}

// ============================================
// PUBLIC FUNCTION STUBS
// ============================================

export async function createBooking(
  input: CreateBookingInput,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<BookingOutput> {
  // Validate patient
  const patientId = await getPatientIdFromUser(reqUser);

  // Parse date and time to create scheduledStart and scheduledEnd
  const requestDate = new Date(input.date);
  const [startHours, startMinutes] = input.startTime.split(":").map(Number);
  const scheduledStart = new Date(requestDate);
  scheduledStart.setHours(startHours, startMinutes, 0, 0);

  const scheduledEnd = new Date(scheduledStart);
  scheduledEnd.setMinutes(scheduledEnd.getMinutes() + input.durationMinutes);

  // Validate the requested time is in the future
  if (scheduledStart <= new Date()) {
    throw ApiError.badRequest("INVALID_DATE", "Booking date/time must be in the future");
  }

  // Validate duration is reasonable (already validated by Zod, but double-check)
  if (input.durationMinutes < 15 || input.durationMinutes > 480) {
    throw ApiError.badRequest("INVALID_DURATION", "Duration must be between 15 and 480 minutes");
  }

  // Validate booking creation (physiotherapist, service, address, etc.)
  const { physiotherapist, service, patientAddress } = await validateBookingCreation(patientId, input);

  // Check availability using existing availability module
  const availabilityCheck = await checkAvailability({
    date: input.date,
    startTime: input.startTime,
    durationMinutes: input.durationMinutes,
  });

  if (!availabilityCheck.available) {
    throw ApiError.conflict("NOT_AVAILABLE", "Physiotherapist is not available at the requested time");
  }

  // Check for double-booking conflicts
  await checkBookingConflict(physiotherapist.id, scheduledStart, scheduledEnd);

  // Create booking and initial status history in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check for conflicts within transaction (race condition protection)
    const conflict = await tx.booking.findFirst({
      where: {
        physiotherapistId: physiotherapist.id,
        status: {
          in: ["REQUESTED", "ACCEPTED", "CONFIRMED"],
        },
        scheduledStart: { lt: scheduledEnd },
        scheduledEnd: { gt: scheduledStart },
      },
    });

    if (conflict) {
      throw ApiError.conflict("BOOKING_CONFLICT", "Physiotherapist has an overlapping booking");
    }

    // Create the booking
    const booking = await tx.booking.create({
      data: {
        patientId,
        physiotherapistId: physiotherapist.id,
        serviceId: service.id,
        patientAddressId: patientAddress?.id ?? null,
        clinicId: physiotherapist.clinicId,
        visitType: input.visitType,
        scheduledStart,
        scheduledEnd,
        durationMinutes: input.durationMinutes,
        status: "REQUESTED",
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
        changedByUserId: reqUser.sub,
        note: "Booking requested by patient",
      },
    });

    return booking;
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
    throw ApiError.internal("BOOKING_NOT_FOUND", "Booking created but not found");
  }

  return {
    ...bookingWithRelations,
    statusHistory: getBookingStatusHistoryOutput(bookingWithRelations.statusHistory),
  };
}

export async function getPatientBookings(
  query: ListBookingsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<PaginatedBookings> {
  // TODO: Implement
  throw new Error("Not implemented");
}

export async function getBookingById(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<BookingOutput> {
  // TODO: Implement
  throw new Error("Not implemented");
}

export async function cancelBooking(
  params: BookingIdParam,
  input: CancelBookingInput,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<BookingOutput> {
  // TODO: Implement
  throw new Error("Not implemented");
}

export async function rescheduleBooking(
  params: BookingIdParam,
  input: RescheduleBookingInput,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<BookingOutput> {
  // TODO: Implement
  throw new Error("Not implemented");
}

export async function getPhysiotherapistRequests(
  query: ListBookingsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<PaginatedBookings> {
  // TODO: Implement
  throw new Error("Not implemented");
}

export async function acceptBooking(
  params: BookingIdParam,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<BookingOutput> {
  // TODO: Implement
  throw new Error("Not implemented");
}

export async function declineBooking(
  params: BookingIdParam,
  input: { reason?: string | null },
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<BookingOutput> {
  // TODO: Implement
  throw new Error("Not implemented");
}