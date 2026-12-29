import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { checkPhysiotherapistEligibility } from "./eligibility.js";
import { validateHomeVisitTransition } from "./status-transitions.js";

/**
 * Assign a HomeVisit to an eligible physiotherapist.
 * - Booking must exist and be a HOME_VISIT
 * - HomeVisit must be in REQUESTED status
 * - Physiotherapist must be eligible for the visit
 * - Transitions REQUESTED -> ASSIGNED
 */
export async function assignHomeVisit(
  bookingId: string,
  physiotherapistId: string,
  assignmentNotes?: string | null,
  reqUser?: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
  assignedAt: Date;
}> {
  // 1. Fetch booking with necessary details
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      patientId: true,
      physiotherapistId: true,
      serviceId: true,
      patientAddressId: true,
      visitType: true,
      scheduledStart: true,
      scheduledEnd: true,
      durationMinutes: true,
      status: true,
      clinicId: true,
    },
  });

  if (!booking) {
    throw ApiError.notFound("BOOKING_NOT_FOUND", "Booking not found");
  }

  // Authorization check - who can assign?
  // Only PATIENT (owner) or CLINIC_ADMIN/RECEPTIONIST (for their clinic) can assign.
  // PLATFORM_ADMIN is intentionally NOT allowed (Phase 2C A).
  if (reqUser) {
    const { sub: userId, role, clinicId } = reqUser;

    if (role === "PATIENT") {
      const patient = await prisma.patient.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!patient || patient.id !== booking.patientId) {
        throw ApiError.forbidden("FORBIDDEN", "Cannot assign home visit for another patient");
      }
    } else if (role === "CLINIC_ADMIN" || role === "RECEPTIONIST") {
      if (!clinicId || booking.clinicId !== clinicId) {
        throw ApiError.forbidden("FORBIDDEN", "Booking not in your clinic");
      }
    } else {
      // Defense-in-depth (Phase 2C A): the route already restricts assign to
      // PATIENT / CLINIC_ADMIN / RECEPTIONIST; reject any other role here too.
      throw ApiError.forbidden("FORBIDDEN", "Insufficient permissions to assign home visit");
    }
  }

  // 2. Verify this is a home visit booking
  if (booking.visitType !== "HOME_VISIT") {
    throw ApiError.badRequest("HOME_VISIT_NOT_ALLOWED", "Booking is not a home visit");
  }

  // 3. Verify booking is in REQUESTED status (HomeVisit not yet created or in REQUESTED)
  // The HomeVisit record may not exist yet - we check/create it
  let homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    select: { id: true, bookingId: true, status: true, assignedAt: true },
  });

  if (homeVisit) {
    // HomeVisit exists - verify it's in REQUESTED status
    if (homeVisit.status !== "REQUESTED") {
      throw ApiError.badRequest(
        "INVALID_STATUS",
        `Home visit is in ${homeVisit.status} status. Only REQUESTED visits can be assigned.`
      );
    }
  } else {
    // HomeVisit doesn't exist yet - verify booking status allows assignment
    if (booking.status !== "REQUESTED") {
      throw ApiError.badRequest(
        "INVALID_STATUS",
        `Booking is in ${booking.status} status. Only REQUESTED bookings can be assigned.`
      );
    }
  }

  // 4. Verify the target physiotherapist exists and is active/verified
  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { id: physiotherapistId },
    select: {
      id: true,
      clinicId: true,
      isActive: true,
      verificationStatus: true,
      userId: true,
      user: { select: { accountStatus: true } },
    },
  });

  if (!physiotherapist) {
    throw ApiError.notFound("PHYSIOTHERAPIST_NOT_FOUND", "Physiotherapist not found");
  }

  if (!physiotherapist.isActive) {
    throw ApiError.badRequest("PHYSIOTHERAPIST_INACTIVE", "Physiotherapist is not active");
  }

  if (physiotherapist.verificationStatus !== "VERIFIED") {
    throw ApiError.badRequest("PHYSIOTHERAPIST_NOT_VERIFIED", "Physiotherapist is not verified");
  }

  if (physiotherapist.user.accountStatus !== "ACTIVE") {
    throw ApiError.badRequest("PHYSIOTHERAPIST_ACCOUNT_INACTIVE", "Physiotherapist account is not active");
  }

  if ((reqUser?.role === "CLINIC_ADMIN" || reqUser?.role === "RECEPTIONIST") && physiotherapist.clinicId !== booking.clinicId) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot assign a provider outside this clinic");
  }

  if (!booking.patientAddressId) {
    throw ApiError.badRequest("ADDRESS_REQUIRED", "Home visits require a patient address");
  }
  // 5. Check eligibility using the existing eligibility service
  const eligibility = await checkPhysiotherapistEligibility(
    physiotherapistId,
    booking.serviceId,
    booking.patientAddressId,
    booking.scheduledStart,
    booking.durationMinutes
  );

  if (!eligibility.eligible) {
    throw ApiError.badRequest(
      "PROVIDER_INELIGIBLE",
      `Physiotherapist is not eligible for this home visit: ${eligibility.reasons.join("; ")}`
    );
  }

  // 7. Perform assignment in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    if (homeVisit) {
      const currentHomeVisit = await tx.homeVisit.findUnique({
        where: { bookingId },
        select: { status: true },
      });

      if (!currentHomeVisit || currentHomeVisit.status !== "REQUESTED") {
        throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot assign");
      }
    } else {
      const currentBooking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { status: true },
      });

      if (!currentBooking || currentBooking.status !== "REQUESTED") {
        throw ApiError.conflict("STATUS_CHANGED", "Booking status has changed, cannot assign");
      }
    }

    // Validate the status transition
    validateHomeVisitTransition("REQUESTED", "ASSIGNED");

    // Create or update HomeVisit record
    const homeVisitSelect = {
      id: true,
      bookingId: true,
      status: true,
      assignedAt: true,
    } as const;

    if (homeVisit) {
      homeVisit = await tx.homeVisit.update({
        where: { bookingId },
        data: {
          status: "ASSIGNED",
          assignedAt: new Date(),
          assignmentNotes: assignmentNotes ?? null,
        },
        select: homeVisitSelect,
      });
    } else {
      homeVisit = await tx.homeVisit.create({
        data: {
          bookingId,
          status: "ASSIGNED",
          assignedAt: new Date(),
          assignmentNotes: assignmentNotes ?? null,
        },
        select: homeVisitSelect,
      });
    }

    // Create status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: homeVisit.id,
        fromStatus: "REQUESTED",
        toStatus: "ASSIGNED",
        changedByUserId: reqUser?.sub ?? null,
        note: assignmentNotes ?? "Home visit assigned to physiotherapist",
      },
    });

    // Update booking status to ACCEPTED (booking-level status)
    // This aligns with the existing booking flow where REQUESTED -> ACCEPTED means provider accepted
    await tx.booking.update({
      where: { id: bookingId },
      data: { status: "ACCEPTED", physiotherapistId, clinicId: physiotherapist.clinicId },
    });

    // Create booking status history entry
    await tx.bookingStatusHistory.create({
      data: {
        bookingId,
        fromStatus: "REQUESTED",
        toStatus: "ACCEPTED",
        changedByUserId: reqUser?.sub ?? null,
        note: "Home visit assigned to physiotherapist",
      },
    });

    return homeVisit;
  });

  // Result has all fields since we returned the full homeVisit from the transaction
  return {
    homeVisitId: result.id,
    bookingId: bookingId,
    status: result.status,
    assignedAt: result.assignedAt!,
  };
}

/**
 * Get HomeVisit by bookingId with basic details
 */
export async function getHomeVisitByBookingId(bookingId: string) {
  return prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          patientId: true,
          physiotherapistId: true,
          serviceId: true,
          patientAddressId: true,
          visitType: true,
          scheduledStart: true,
          scheduledEnd: true,
          durationMinutes: true,
          status: true,
        },
      },
      statusHistory: {
        orderBy: { createdAt: "asc" },
      },
    },
  });
}