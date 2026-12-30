import {clearPoint} from "../../tracking/routes.js";
import { indiaDay, indiaTime } from "../../availability/services/india-time.js";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { validateHomeVisitTransition, type HomeVisitStatus } from "./status-transitions.js";
import type { Prisma } from "@prisma/client";
import type { ListHomeVisitsQuery } from "../schemas/home-visit.js";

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

/**
 * ASSIGNED → ACCEPTED
 * Physiotherapist accepts an assigned home visit.
 * - Only the assigned physiotherapist can accept
 * - HomeVisit must be in ASSIGNED status
 * - Synchronizes booking status: ACCEPTED → CONFIRMED
 */
export async function acceptHomeVisit(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
  acceptedAt: Date;
}> {
  // 1. Only physiotherapists can accept home visits
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // 2. Fetch the HomeVisit with booking details
  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          physiotherapistId: true,
          status: true,
          scheduledStart: true,
          scheduledEnd: true,
          durationMinutes: true,
        },
      },
    },
  });

  if (!homeVisit) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found for this booking");
  }

  // 3. Verify the home visit is assigned to this physiotherapist
  if (homeVisit.booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot accept a home visit assigned to another physiotherapist");
  }

  // 4. Verify HomeVisit is in ASSIGNED status
  if (homeVisit.status !== "ASSIGNED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot accept home visit with status ${homeVisit.status}. Only ASSIGNED visits can be accepted.`
    );
  }

  // 5. Verify booking status is ACCEPTED (set during assignment)
  if (homeVisit.booking.status !== "ACCEPTED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Booking is in ${homeVisit.booking.status} status. Expected ACCEPTED for an assigned home visit.`
    );
  }

  // 6. Re-check availability and conflicts (following existing booking pattern)
  if (homeVisit.booking.scheduledStart <= new Date()) {
    throw ApiError.conflict("INVALID_DATE", "This appointment time has already passed");
  }
  const scheduledDate = indiaDay(homeVisit.booking.scheduledStart);
  const scheduledTime = indiaTime(homeVisit.booking.scheduledStart);
  const { checkAvailability } = await import("../../availability/services/availability.js");

  const availabilityCheck = await checkAvailability({
    date: scheduledDate,
    startTime: scheduledTime,
    durationMinutes: homeVisit.booking.durationMinutes,
  }, physiotherapistId);

  if (!availabilityCheck.available) {
    throw ApiError.conflict("NOT_AVAILABLE", "Physiotherapist is no longer available at the requested time");
  }

  await checkBookingConflict(physiotherapistId, homeVisit.booking.scheduledStart, homeVisit.booking.scheduledEnd, bookingId);

  // 7. Validate the HomeVisit status transition
  validateHomeVisitTransition("ASSIGNED", "ACCEPTED");

  // 8. Perform acceptance in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    const currentHomeVisit = await tx.homeVisit.findUnique({
      where: { bookingId },
      select: { status: true },
    });

    if (!currentHomeVisit || currentHomeVisit.status !== "ASSIGNED") {
      throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot accept");
    }

    const currentBooking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "ACCEPTED") {
      throw ApiError.conflict("STATUS_CHANGED", "Booking status has changed, cannot accept");
    }

    // Update HomeVisit status to ACCEPTED
    const updatedHomeVisit = await tx.homeVisit.update({
      where: { bookingId },
      data: {
        status: "ACCEPTED",
        acceptedAt: new Date(),
      },
      select: {
        id: true,
        bookingId: true,
        status: true,
        acceptedAt: true,
      },
    });

    // Create HomeVisit status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: updatedHomeVisit.id,
        fromStatus: "ASSIGNED",
        toStatus: "ACCEPTED",
        changedByUserId: reqUser.sub,
        note: "Home visit accepted by physiotherapist",
      },
    });

    // Synchronize booking status: ACCEPTED → CONFIRMED
    // This aligns with the booking lifecycle where acceptance by physiotherapist confirms the booking
    await tx.booking.update({
      where: { id: bookingId },
      data: { status: "CONFIRMED" },
    });

    // Create booking status history entry
    await tx.bookingStatusHistory.create({
      data: {
        bookingId,
        fromStatus: "ACCEPTED",
        toStatus: "CONFIRMED",
        changedByUserId: reqUser.sub,
        note: "Home visit accepted and booking confirmed by physiotherapist",
      },
    });

    return updatedHomeVisit;
  });

  return {
    homeVisitId: result.id,
    bookingId: result.bookingId,
    status: result.status,
    acceptedAt: result.acceptedAt!,
  };
}

/**
 * ACCEPTED → ON_THE_WAY
 * Physiotherapist marks the home visit as "on the way" to the patient's location.
 * - Only the assigned physiotherapist can perform this action
 * - HomeVisit must be in ACCEPTED status
 * - Does not change Booking status (booking remains CONFIRMED)
 * - Records onTheWayAt timestamp
 */
export async function markHomeVisitOnTheWay(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
  onTheWayAt: Date;
}> {
  // 1. Only physiotherapists can mark on the way
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // 2. Fetch the HomeVisit with booking details
  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          physiotherapistId: true,
          status: true,
        },
      },
    },
  });

  if (!homeVisit) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found for this booking");
  }

  // 3. Verify the home visit is assigned to this physiotherapist
  if (homeVisit.booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot modify a home visit assigned to another physiotherapist");
  }

  // 4. Verify HomeVisit is in ACCEPTED status
  if (homeVisit.status !== "ACCEPTED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot mark on the way: home visit is in ${homeVisit.status} status. Only ACCEPTED visits can be marked ON_THE_WAY.`
    );
  }

  // 5. Validate the HomeVisit status transition
  validateHomeVisitTransition("ACCEPTED", "ON_THE_WAY");

  // 6. Perform the transition in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    const currentHomeVisit = await tx.homeVisit.findUnique({
      where: { bookingId },
      select: { status: true },
    });

    if (!currentHomeVisit || currentHomeVisit.status !== "ACCEPTED") {
      throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot mark on the way");
    }

    // Update HomeVisit status to ON_THE_WAY
    const updatedHomeVisit = await tx.homeVisit.update({
      where: { bookingId },
      data: {
        status: "ON_THE_WAY",
        onTheWayAt: new Date(),
      },
      select: {
        id: true,
        bookingId: true,
        status: true,
        onTheWayAt: true,
      },
    });

    // Create HomeVisit status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: updatedHomeVisit.id,
        fromStatus: "ACCEPTED",
        toStatus: "ON_THE_WAY",
        changedByUserId: reqUser.sub,
        note: "Physiotherapist marked as on the way to patient location",
      },
    });

    // Booking status remains CONFIRMED - no change needed
    // The booking lifecycle CONFIRMED is the correct state for a visit that has been accepted

    return updatedHomeVisit;
  });

  return {
    homeVisitId: result.id,
    bookingId: result.bookingId,
    status: result.status,
    onTheWayAt: result.onTheWayAt!,
  };
}

/**
 * ON_THE_WAY → ARRIVED
 * Physiotherapist marks arrival at the patient's location.
 * - Only the assigned physiotherapist can perform this action
 * - HomeVisit must be in ON_THE_WAY status
 * - Does not change Booking status (booking remains CONFIRMED)
 * - Records arrivedAt timestamp
 */
export async function markHomeVisitArrived(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
  arrivedAt: Date;
}> {
  // 1. Only physiotherapists can mark arrival
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // 2. Fetch the HomeVisit with booking details
  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          physiotherapistId: true,
          status: true,
        },
      },
    },
  });

  if (!homeVisit) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found for this booking");
  }

  // 3. Verify the home visit is assigned to this physiotherapist
  if (homeVisit.booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot modify a home visit assigned to another physiotherapist");
  }

  // 4. Verify HomeVisit is in ON_THE_WAY status
  if (homeVisit.status !== "ON_THE_WAY") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot mark arrived: home visit is in ${homeVisit.status} status. Only ON_THE_WAY visits can be marked ARRIVED.`
    );
  }

  // 5. Validate the HomeVisit status transition
  validateHomeVisitTransition("ON_THE_WAY", "ARRIVED");

  // 6. Perform the transition in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    const currentHomeVisit = await tx.homeVisit.findUnique({
      where: { bookingId },
      select: { status: true },
    });

    if (!currentHomeVisit || currentHomeVisit.status !== "ON_THE_WAY") {
      throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot mark arrived");
    }

    // Update HomeVisit status to ARRIVED
    const updatedHomeVisit = await tx.homeVisit.update({
      where: { bookingId },
      data: {
        status: "ARRIVED",
        arrivedAt: new Date(),
      },
      select: {
        id: true,
        bookingId: true,
        status: true,
        arrivedAt: true,
      },
    });

    // Create HomeVisit status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: updatedHomeVisit.id,
        fromStatus: "ON_THE_WAY",
        toStatus: "ARRIVED",
        changedByUserId: reqUser.sub,
        note: "Physiotherapist arrived at patient location",
      },
    });

    // Booking status remains CONFIRMED - no change needed

    return updatedHomeVisit;
  });

  clearPoint(bookingId);
  return {
    homeVisitId: result.id,
    bookingId: result.bookingId,
    status: result.status,
    arrivedAt: result.arrivedAt!,
  };
}

/**
 * ARRIVED → IN_SESSION
 * Physiotherapist starts the treatment session at the patient's location.
 * - Only the assigned physiotherapist can perform this action
 * - HomeVisit must be in ARRIVED status
 * - Does not change Booking status (booking remains CONFIRMED)
 * - Records sessionStartAt timestamp
 */
export async function startHomeVisitSession(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
  sessionStartAt: Date;
}> {
  // 1. Only physiotherapists can start the session
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // 2. Fetch the HomeVisit with booking details
  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          physiotherapistId: true,
          status: true,
        },
      },
    },
  });

  if (!homeVisit) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found for this booking");
  }

  // 3. Verify the home visit is assigned to this physiotherapist
  if (homeVisit.booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot modify a home visit assigned to another physiotherapist");
  }

  // 4. Verify HomeVisit is in ARRIVED status
  if (homeVisit.status !== "ARRIVED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot start session: home visit is in ${homeVisit.status} status. Only ARRIVED visits can start a session.`
    );
  }

  // 5. Validate the HomeVisit status transition
  validateHomeVisitTransition("ARRIVED", "IN_SESSION");

  // 6. Perform the transition in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    const currentHomeVisit = await tx.homeVisit.findUnique({
      where: { bookingId },
      select: { status: true },
    });

    if (!currentHomeVisit || currentHomeVisit.status !== "ARRIVED") {
      throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot start session");
    }

    // Update HomeVisit status to IN_SESSION
    const updatedHomeVisit = await tx.homeVisit.update({
      where: { bookingId },
      data: {
        status: "IN_SESSION",
        sessionStartAt: new Date(),
      },
      select: {
        id: true,
        bookingId: true,
        status: true,
        sessionStartAt: true,
      },
    });

    // Create HomeVisit status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: updatedHomeVisit.id,
        fromStatus: "ARRIVED",
        toStatus: "IN_SESSION",
        changedByUserId: reqUser.sub,
        note: "Physiotherapist started the treatment session",
      },
    });

    // Booking status remains CONFIRMED - no change needed

    return updatedHomeVisit;
  });

  return {
    homeVisitId: result.id,
    bookingId: result.bookingId,
    status: result.status,
    sessionStartAt: result.sessionStartAt!,
  };
}

/**
 * IN_SESSION → COMPLETED
 * Physiotherapist completes the home visit session.
 * - Only the assigned physiotherapist can perform this action
 * - HomeVisit must be in IN_SESSION status
 * - Synchronizes booking status: CONFIRMED → COMPLETED (following existing booking lifecycle)
 * - Records completedAt timestamp
 */
export async function completeHomeVisit(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
  completedAt: Date;
}> {
  // 1. Only physiotherapists can complete the visit
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // 2. Fetch the HomeVisit with booking details
  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          physiotherapistId: true,
          status: true,
        },
      },
    },
  });

  if (!homeVisit) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found for this booking");
  }

  // 3. Verify the home visit is assigned to this physiotherapist
  if (homeVisit.booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot complete a home visit assigned to another physiotherapist");
  }

  // 4. Verify HomeVisit is in IN_SESSION status
  if (homeVisit.status !== "IN_SESSION") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot complete: home visit is in ${homeVisit.status} status. Only IN_SESSION visits can be completed.`
    );
  }

  // 5. Verify booking status is CONFIRMED (the expected state after acceptance)
  if (homeVisit.booking.status !== "CONFIRMED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Booking is in ${homeVisit.booking.status} status. Expected CONFIRMED for an active home visit.`
    );
  }

  // 6. Validate the HomeVisit status transition
  validateHomeVisitTransition("IN_SESSION", "COMPLETED");

  // 7. Perform the transition in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    const currentHomeVisit = await tx.homeVisit.findUnique({
      where: { bookingId },
      select: { status: true },
    });

    if (!currentHomeVisit || currentHomeVisit.status !== "IN_SESSION") {
      throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot complete");
    }

    const currentBooking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "CONFIRMED") {
      throw ApiError.conflict("STATUS_CHANGED", "Booking status has changed, cannot complete home visit");
    }

    // Update HomeVisit status to COMPLETED
    const updatedHomeVisit = await tx.homeVisit.update({
      where: { bookingId },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
      },
      select: {
        id: true,
        bookingId: true,
        status: true,
        completedAt: true,
      },
    });

    // Create HomeVisit status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: updatedHomeVisit.id,
        fromStatus: "IN_SESSION",
        toStatus: "COMPLETED",
        changedByUserId: reqUser.sub,
        note: "Physiotherapist completed the home visit session",
      },
    });

    // Synchronize booking status: CONFIRMED → COMPLETED
    // This follows the existing booking lifecycle where physiotherapist marks completion
    await tx.booking.update({
      where: { id: bookingId },
      data: { status: "COMPLETED" },
    });

    // Create booking status history entry
    await tx.bookingStatusHistory.create({
      data: {
        bookingId,
        fromStatus: "CONFIRMED",
        toStatus: "COMPLETED",
        changedByUserId: reqUser.sub,
        note: "Home visit completed by physiotherapist",
      },
    });

    return updatedHomeVisit;
  });

  return {
    homeVisitId: result.id,
    bookingId: result.bookingId,
    status: result.status,
    completedAt: result.completedAt!,
  };
}

/**
 * ARRIVED → NO_SHOW
 * Physiotherapist marks the patient as no-show after arriving at the location.
 * - Only the assigned physiotherapist can perform this action
 * - HomeVisit must be in ARRIVED status (following HomeVisit status transitions)
 * - Synchronizes booking status: CONFIRMED → NO_SHOW (following existing booking lifecycle)
 * - No dedicated noShowAt timestamp field exists in schema; status change is recorded in history
 */
export async function markHomeVisitNoShow(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
}> {
  // 1. Only physiotherapists can mark no-show
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  // 2. Fetch the HomeVisit with booking details
  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          physiotherapistId: true,
          status: true,
        },
      },
    },
  });

  if (!homeVisit) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found for this booking");
  }

  // 3. Verify the home visit is assigned to this physiotherapist
  if (homeVisit.booking.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden("FORBIDDEN", "Cannot mark no-show for a home visit assigned to another physiotherapist");
  }

  // 4. Verify HomeVisit is in ARRIVED status (only allowed transition per status-transitions)
  if (homeVisit.status !== "ARRIVED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot mark no-show: home visit is in ${homeVisit.status} status. Only ARRIVED visits can be marked NO_SHOW.`
    );
  }

  // 5. Verify booking status is CONFIRMED (required for booking NO_SHOW transition)
  if (homeVisit.booking.status !== "CONFIRMED") {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Booking is in ${homeVisit.booking.status} status. Only CONFIRMED bookings can be marked NO_SHOW.`
    );
  }

  // 6. Validate the HomeVisit status transition
  validateHomeVisitTransition("ARRIVED", "NO_SHOW");

  // 7. Perform the transition in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    const currentHomeVisit = await tx.homeVisit.findUnique({
      where: { bookingId },
      select: { status: true },
    });

    if (!currentHomeVisit || currentHomeVisit.status !== "ARRIVED") {
      throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot mark no-show");
    }

    const currentBooking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { status: true },
    });

    if (!currentBooking || currentBooking.status !== "CONFIRMED") {
      throw ApiError.conflict("STATUS_CHANGED", "Booking status has changed, cannot mark no-show");
    }

    // Update HomeVisit status to NO_SHOW
    // Note: No noShowAt field exists in schema; timestamp captured in status history
    const updatedHomeVisit = await tx.homeVisit.update({
      where: { bookingId },
      data: {
        status: "NO_SHOW",
      },
      select: {
        id: true,
        bookingId: true,
        status: true,
      },
    });

    // Create HomeVisit status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: updatedHomeVisit.id,
        fromStatus: "ARRIVED",
        toStatus: "NO_SHOW",
        changedByUserId: reqUser.sub,
        note: "Patient did not show up for home visit",
      },
    });

    // Synchronize booking status: CONFIRMED → NO_SHOW
    // This follows the existing booking lifecycle (see booking.ts markNoShow)
    await tx.booking.update({
      where: { id: bookingId },
      data: { status: "NO_SHOW" },
    });

    // Create booking status history entry
    await tx.bookingStatusHistory.create({
      data: {
        bookingId,
        fromStatus: "CONFIRMED",
        toStatus: "NO_SHOW",
        changedByUserId: reqUser.sub,
        note: "Patient did not show up for home visit",
      },
    });

    return updatedHomeVisit;
  });

  return {
    homeVisitId: result.id,
    bookingId: result.bookingId,
    status: result.status,
  };
}

/**
 * HomeVisit Cancellation
 * Supports cancellation from: REQUESTED, ASSIGNED, ACCEPTED, ON_THE_WAY, ARRIVED, IN_SESSION → CANCELLED
 * Synchronizes Booking: REQUESTED/ACCEPTED/CONFIRMED → CANCELLED
 * Authorization: Patient (owner), Assigned Physiotherapist, Clinic
 * Admin/Receptionist (clinic). PLATFORM_ADMIN is NOT authorized (Phase 2C A).
 */
export async function cancelHomeVisit(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
  cancellationReason?: string | null
): Promise<{
  homeVisitId: string;
  bookingId: string;
  status: string;
}> {
  // 1. Fetch the HomeVisit with booking and patient details for authorization
  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        select: {
          id: true,
          patientId: true,
          physiotherapistId: true,
          status: true,
          clinicId: true,
        },
      },
    },
  });

  if (!homeVisit) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found for this booking");
  }

  // 2. Authorization check
  const { sub: userId, role, clinicId } = reqUser;
  const booking = homeVisit.booking;

  if (role === "PATIENT") {
    const patient = await prisma.patient.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!patient || patient.id !== booking.patientId) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot cancel another patient's home visit");
    }
  } else if (role === "PHYSIOTHERAPIST") {
    const physiotherapist = await prisma.physiotherapist.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!physiotherapist || physiotherapist.id !== booking.physiotherapistId) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot cancel a home visit assigned to another physiotherapist");
    }
  } else if (role === "CLINIC_ADMIN" || role === "RECEPTIONIST") {
    if (!clinicId || booking.clinicId !== clinicId) {
      throw ApiError.forbidden("FORBIDDEN", "Home visit not in your clinic");
    }
  } else {
    // No PLATFORM_ADMIN bypass (Phase 2C A): cancellation is limited to the
    // patient-owner, the assigned physiotherapist, or clinic staff of the
    // booking's own clinic. Defense-in-depth beyond the route-level roles.
    throw ApiError.forbidden("FORBIDDEN", "Insufficient permissions to cancel home visit");
  }

  // 3. Verify HomeVisit status allows cancellation (per status-transitions.ts)
  const cancellableHomeVisitStatuses = ["REQUESTED", "ASSIGNED", "ACCEPTED", "ON_THE_WAY", "ARRIVED", "IN_SESSION"];
  if (!cancellableHomeVisitStatuses.includes(homeVisit.status)) {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot cancel home visit with status ${homeVisit.status}. Only ${cancellableHomeVisitStatuses.join(", ")} can be cancelled.`
    );
  }

  // 4. Verify Booking status allows cancellation
  const cancellableBookingStatuses = ["REQUESTED", "ACCEPTED", "CONFIRMED"];
  if (!cancellableBookingStatuses.includes(booking.status)) {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Cannot cancel booking with status ${booking.status}. Only ${cancellableBookingStatuses.join(", ")} can be cancelled.`
    );
  }

  // 5. Validate the HomeVisit status transition
  validateHomeVisitTransition(homeVisit.status as HomeVisitStatus, "CANCELLED");

  // 6. Perform the cancellation in a transaction
  const result = await prisma.$transaction(async (tx) => {
    // Double-check status hasn't changed (race condition protection)
    const currentHomeVisit = await tx.homeVisit.findUnique({
      where: { bookingId },
      select: { status: true },
    });

    if (!currentHomeVisit || !cancellableHomeVisitStatuses.includes(currentHomeVisit.status)) {
      throw ApiError.conflict("STATUS_CHANGED", "Home visit status has changed, cannot cancel");
    }

    const currentBooking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { status: true },
    });

    if (!currentBooking || !cancellableBookingStatuses.includes(currentBooking.status)) {
      throw ApiError.conflict("STATUS_CHANGED", "Booking status has changed, cannot cancel home visit");
    }

    // Update HomeVisit status to CANCELLED
    const updatedHomeVisit = await tx.homeVisit.update({
      where: { bookingId },
      data: {
        status: "CANCELLED",
        cancellationReason: cancellationReason ?? null,
      },
      select: {
        id: true,
        bookingId: true,
        status: true,
      },
    });

    // Create HomeVisit status history entry
    await tx.homeVisitStatusHistory.create({
      data: {
        homeVisitId: updatedHomeVisit.id,
        fromStatus: currentHomeVisit.status,
        toStatus: "CANCELLED",
        changedByUserId: reqUser.sub,
        note: cancellationReason ?? "Home visit cancelled",
      },
    });

    // Synchronize booking status: REQUESTED/ACCEPTED/CONFIRMED → CANCELLED
    await tx.booking.update({
      where: { id: bookingId },
      data: { status: "CANCELLED" },
    });

    // Create booking status history entry
    await tx.bookingStatusHistory.create({
      data: {
        bookingId,
        fromStatus: currentBooking.status,
        toStatus: "CANCELLED",
        changedByUserId: reqUser.sub,
        note: cancellationReason ?? "Home visit cancelled",
      },
    });

    return updatedHomeVisit;
  });

  clearPoint(bookingId);
  return {
    homeVisitId: result.id,
    bookingId: result.bookingId,
    status: result.status,
  };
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

/**
 * Patient-scoped: Get paginated list of home visits for the authenticated patient.
 * Only the patient who owns the home visits can access them.
 */
export async function getMyHomeVisits(
  query: ListHomeVisitsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisits: Array<{
    id: string;
    bookingId: string;
    status: string;
    assignedAt: Date | null;
    acceptedAt: Date | null;
    onTheWayAt: Date | null;
    arrivedAt: Date | null;
    sessionStartAt: Date | null;
    sessionEndAt: Date | null;
    completedAt: Date | null;
    cancellationReason: string | null;
    createdAt: Date;
    updatedAt: Date;
    booking: {
      id: string;
      scheduledStart: Date;
      scheduledEnd: Date;
      durationMinutes: number;
      status: string;
      visitType: string;
      service: { id: string; name: string };
      physiotherapist: {
        id: string;
        displayName: string;
        user: { id: string; name: string; email: string | null; phone: string | null };
      };
      patientAddress: {
        id: string;
        label: string;
        addressLine1: string;
        addressLine2: string | null;
        city: string;
        state: string;
        postalCode: string;
      } | null;
    };
    statusHistory: Array<{
      id: string;
      homeVisitId: string;
      fromStatus: string | null;
      toStatus: string;
      changedByUserId: string | null;
      note: string | null;
      createdAt: Date;
    }>;
  }>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const patientId = await getPatientIdFromUser(reqUser);

  const where: Prisma.HomeVisitWhereInput = {
    booking: {
      patientId,
    },
  };

  if (query.status) {
    where.status = query.status;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [homeVisits, total] = await Promise.all([
    prisma.homeVisit.findMany({
      where,
      include: {
        booking: {
          include: {
            service: { select: { id: true, name: true } },
            physiotherapist: {
              select: {
                id: true,
                displayName: true,
                user: { select: { id: true, name: true, email: true, phone: true } },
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
          },
        },
        statusHistory: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.homeVisit.count({ where }),
  ]);

  return {
    homeVisits: homeVisits.map((hv) => ({
      id: hv.id,
      bookingId: hv.bookingId,
      status: hv.status,
      assignedAt: hv.assignedAt,
      acceptedAt: hv.acceptedAt,
      onTheWayAt: hv.onTheWayAt,
      arrivedAt: hv.arrivedAt,
      sessionStartAt: hv.sessionStartAt,
      sessionEndAt: hv.sessionEndAt,
      completedAt: hv.completedAt,
      cancellationReason: hv.cancellationReason,
      createdAt: hv.createdAt,
      updatedAt: hv.updatedAt,
      booking: {
        id: hv.booking.id,
        scheduledStart: hv.booking.scheduledStart,
        scheduledEnd: hv.booking.scheduledEnd,
        durationMinutes: hv.booking.durationMinutes,
        status: hv.booking.status,
        visitType: hv.booking.visitType,
        service: hv.booking.service,
        physiotherapist: hv.booking.physiotherapist,
        patientAddress: hv.booking.patientAddress,
      },
      statusHistory: hv.statusHistory,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

/**
 * Patient-scoped: Get a single home visit by ID for the authenticated patient.
 * Only the patient who owns the home visit can access it.
 * Prevents IDOR by verifying ownership before returning data.
 */
export async function getMyHomeVisitById(
  bookingId: string,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  id: string;
  bookingId: string;
  status: string;
  assignedAt: Date | null;
  acceptedAt: Date | null;
  onTheWayAt: Date | null;
  arrivedAt: Date | null;
  sessionStartAt: Date | null;
  sessionEndAt: Date | null;
  completedAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  booking: {
    id: string;
    scheduledStart: Date;
    scheduledEnd: Date;
    durationMinutes: number;
    status: string;
    visitType: string;
    service: { id: string; name: string };
    physiotherapist: {
      id: string;
      displayName: string;
      user: { id: string; name: string; email: string | null; phone: string | null };
    };
    patientAddress: {
      id: string;
      label: string;
      addressLine1: string;
      addressLine2: string | null;
      city: string;
      state: string;
      postalCode: string;
    } | null;
  };
  statusHistory: Array<{
    id: string;
    homeVisitId: string;
    fromStatus: string | null;
    toStatus: string;
    changedByUserId: string | null;
    note: string | null;
    createdAt: Date;
  }>;
}> {
  const patientId = await getPatientIdFromUser(reqUser);

  const homeVisit = await prisma.homeVisit.findUnique({
    where: { bookingId },
    include: {
      booking: {
        include: {
          service: { select: { id: true, name: true } },
          physiotherapist: {
            select: {
              id: true,
              displayName: true,
              user: { select: { id: true, name: true, email: true, phone: true } },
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
        },
      },
      statusHistory: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!homeVisit || !homeVisit.booking || homeVisit.booking.patientId !== patientId) {
    throw ApiError.notFound("HOME_VISIT_NOT_FOUND", "Home visit not found or access denied");
  }

  return {
    id: homeVisit.id,
    bookingId: homeVisit.bookingId,
    status: homeVisit.status,
    assignedAt: homeVisit.assignedAt,
    acceptedAt: homeVisit.acceptedAt,
    onTheWayAt: homeVisit.onTheWayAt,
    arrivedAt: homeVisit.arrivedAt,
    sessionStartAt: homeVisit.sessionStartAt,
    sessionEndAt: homeVisit.sessionEndAt,
    completedAt: homeVisit.completedAt,
    cancellationReason: homeVisit.cancellationReason,
    createdAt: homeVisit.createdAt,
    updatedAt: homeVisit.updatedAt,
    booking: {
      id: homeVisit.booking.id,
      scheduledStart: homeVisit.booking.scheduledStart,
      scheduledEnd: homeVisit.booking.scheduledEnd,
      durationMinutes: homeVisit.booking.durationMinutes,
      status: homeVisit.booking.status,
      visitType: homeVisit.booking.visitType,
      service: homeVisit.booking.service,
      physiotherapist: homeVisit.booking.physiotherapist,
      patientAddress: homeVisit.booking.patientAddress,
    },
    statusHistory: homeVisit.statusHistory,
  };
}

/**
 * Physiotherapist-scoped: Get paginated list of home visits assigned to the
 * authenticated physiotherapist.
 * - Resolves the physiotherapist from reqUser (never trusts a client-supplied id)
 * - Filters by the related Booking's physiotherapistId
 * - Because every returned visit is assigned to this physiotherapist, the full
 *   patient address is intentionally exposed (required to reach the patient).
 * - Only a minimal patient summary (name/phone) is included — no medical data.
 */
export async function getAssignedHomeVisits(
  query: ListHomeVisitsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<{
  homeVisits: Array<{
    id: string;
    bookingId: string;
    status: string;
    assignedAt: Date | null;
    acceptedAt: Date | null;
    onTheWayAt: Date | null;
    arrivedAt: Date | null;
    sessionStartAt: Date | null;
    sessionEndAt: Date | null;
    completedAt: Date | null;
    cancellationReason: string | null;
    createdAt: Date;
    updatedAt: Date;
    booking: {
      id: string;
      scheduledStart: Date;
      scheduledEnd: Date;
      durationMinutes: number;
      status: string;
      visitType: string;
      service: { id: string; name: string };
      patient: {
        id: string;
        firstName: string;
        lastName: string;
        phone: string | null;
      };
      patientAddress: {
        id: string;
        label: string;
        addressLine1: string;
        addressLine2: string | null;
        city: string;
        state: string;
        postalCode: string;
      } | null;
    };
    statusHistory: Array<{
      id: string;
      homeVisitId: string;
      fromStatus: string | null;
      toStatus: string;
      changedByUserId: string | null;
      note: string | null;
      createdAt: Date;
    }>;
  }>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const where: Prisma.HomeVisitWhereInput = {
    booking: {
      physiotherapistId,
    },
  };

  if (query.status) {
    where.status = query.status;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [homeVisits, total] = await Promise.all([
    prisma.homeVisit.findMany({
      where,
      include: {
        booking: {
          include: {
            service: { select: { id: true, name: true } },
            patient: {
              select: { id: true, firstName: true, lastName: true, phone: true },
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
          },
        },
        statusHistory: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.homeVisit.count({ where }),
  ]);

  return {
    homeVisits: homeVisits.map((hv) => ({
      id: hv.id,
      bookingId: hv.bookingId,
      status: hv.status,
      assignedAt: hv.assignedAt,
      acceptedAt: hv.acceptedAt,
      onTheWayAt: hv.onTheWayAt,
      arrivedAt: hv.arrivedAt,
      sessionStartAt: hv.sessionStartAt,
      sessionEndAt: hv.sessionEndAt,
      completedAt: hv.completedAt,
      cancellationReason: hv.cancellationReason,
      createdAt: hv.createdAt,
      updatedAt: hv.updatedAt,
      booking: {
        id: hv.booking.id,
        scheduledStart: hv.booking.scheduledStart,
        scheduledEnd: hv.booking.scheduledEnd,
        durationMinutes: hv.booking.durationMinutes,
        status: hv.booking.status,
        visitType: hv.booking.visitType,
        service: hv.booking.service,
        patient: hv.booking.patient,
        patientAddress: hv.booking.patientAddress,
      },
      statusHistory: hv.statusHistory,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}
