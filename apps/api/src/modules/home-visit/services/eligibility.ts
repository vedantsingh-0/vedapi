import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type { DayOfWeek } from "@prisma/client";
import type { FindEligibleProvidersQuery } from "../schemas/home-visit.js";

export interface EligibleProviderOutput {
  id: string;
  displayName: string;
  user: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
  };
  serviceAreas: {
    id: string;
    name: string;
    city: string;
    state: string;
    postalCode: string | null;
    latitude: number | null;
    longitude: number | null;
    radiusKm: number;
  }[];
  services: {
    id: string;
    serviceId: string;
    service: {
      id: string;
      name: string;
      visitType: "HOME_VISIT" | "CLINIC_VISIT";
    };
  }[];
  distanceKm?: number;
  estimatedTravelMinutes?: number;
}

export interface ProviderEligibilityCheck {
  physiotherapistId: string;
  eligible: boolean;
  reasons: string[];
  distanceKm?: number;
  estimatedTravelMinutes?: number;
}

/**
 * Calculate distance between two coordinates using Haversine formula
 * This is a lightweight implementation for basic distance calculation
 * Future implementations can integrate with external map providers
 */
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth's radius in kilometers
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRadians(degrees: number): number {
  return degrees * (Math.PI / 180);
}

/**
 * Estimate travel time based on distance
 * This is a simple heuristic - future implementations can use real routing APIs
 * Assumes average urban speed of 25 km/h for home visits
 */
export function estimateTravelTime(distanceKm: number): number {
  const averageSpeedKmh = 25;
  const timeHours = distanceKm / averageSpeedKmh;
  return Math.ceil(timeHours * 60); // Return minutes
}

/**
 * Check if a patient address falls within a physiotherapist's service area
 */
export async function checkServiceAreaMatch(
  patientAddressId: string,
  physiotherapistId: string
): Promise<{ match: boolean; serviceAreaId?: string; distanceKm?: number }> {
  const patientAddress = await prisma.patientAddress.findUnique({
    where: { id: patientAddressId },
    select: {
      id: true,
      city: true,
      state: true,
      postalCode: true,
      latitude: true,
      longitude: true,
    },
  });

  if (!patientAddress) {
    throw ApiError.notFound("PATIENT_ADDRESS_NOT_FOUND", "Patient address not found");
  }

  const serviceAreas = await prisma.serviceArea.findMany({
    where: {
      physiotherapistId,
      isActive: true,
    },
    select: {
      id: true,
      name: true,
      city: true,
      state: true,
      postalCode: true,
      latitude: true,
      longitude: true,
      radiusKm: true,
    },
  });

  if (serviceAreas.length === 0) {
    return { match: false };
  }

  // First, try coordinate-based matching if both have coordinates
  if (
    patientAddress.latitude !== null &&
    patientAddress.longitude !== null
  ) {
    for (const area of serviceAreas) {
      if (area.latitude !== null && area.longitude !== null) {
        const distance = calculateDistance(
          patientAddress.latitude,
          patientAddress.longitude,
          area.latitude,
          area.longitude
        );
        if (distance <= area.radiusKm) {
          return { match: true, serviceAreaId: area.id, distanceKm: distance };
        }
      }
    }
  }

  // Fallback to city/state/postalCode matching
  for (const area of serviceAreas) {
    // Match by city and state (case-insensitive)
    if (
      area.city.toLowerCase() === patientAddress.city.toLowerCase() &&
      area.state.toLowerCase() === patientAddress.state.toLowerCase()
    ) {
      // If postal codes match, it's a strong match
      if (
        area.postalCode &&
        patientAddress.postalCode &&
        area.postalCode === patientAddress.postalCode
      ) {
        return { match: true, serviceAreaId: area.id };
      }
      // City/state match is sufficient for eligibility
      return { match: true, serviceAreaId: area.id };
    }
  }

  return { match: false };
}

/**
 * Check if a physiotherapist is eligible for a home visit
 */
export async function checkPhysiotherapistEligibility(
  physiotherapistId: string,
  serviceId: string,
  patientAddressId: string,
  scheduledStart: Date,
  durationMinutes: number
): Promise<ProviderEligibilityCheck> {
  const reasons: string[] = [];

  // 1. Check physiotherapist is active and verified
  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { id: physiotherapistId },
    select: {
      id: true,
      isActive: true,
      verificationStatus: true,
      userId: true,
      user: { select: { accountStatus: true } },
    },
  });

  if (!physiotherapist) {
    return { physiotherapistId, eligible: false, reasons: ["Physiotherapist not found"] };
  }

  if (!physiotherapist.isActive) {
    reasons.push("Physiotherapist is not active");
  }

  if (physiotherapist.verificationStatus !== "VERIFIED") {
    reasons.push("Physiotherapist is not verified");
  }

  if (physiotherapist.user.accountStatus !== "ACTIVE") {
    reasons.push("Physiotherapist account is not active");
  }

  // 2. Check if physiotherapist offers the requested service
  const physiotherapistService = await prisma.physiotherapistService.findUnique({
    where: {
      physiotherapistId_serviceId: {
        physiotherapistId,
        serviceId,
      },
    },
    select: { isActive: true },
  });

  if (!physiotherapistService || !physiotherapistService.isActive) {
    reasons.push("Physiotherapist does not offer the requested service");
  }

  // 3. Check service area match
  const serviceAreaMatch = await checkServiceAreaMatch(patientAddressId, physiotherapistId);
  if (!serviceAreaMatch.match) {
    reasons.push("Patient address is outside physiotherapist's service area");
  }

  // 4. Check availability for the requested date/time
  const scheduledEnd = new Date(scheduledStart.getTime() + durationMinutes * 60000);
  const dayOfWeek = getDayOfWeek(scheduledStart);
  const startTime = scheduledStart.toTimeString().slice(0, 5); // HH:mm
  const endTime = scheduledEnd.toTimeString().slice(0, 5); // HH:mm

  const availabilitySlot = await prisma.availabilitySlot.findFirst({
    where: {
      physiotherapistId,
      dayOfWeek,
      isActive: true,
      startTime: { lte: startTime },
      endTime: { gte: endTime },
    },
  });

  if (!availabilitySlot) {
    reasons.push("Physiotherapist is not available at the requested time");
  }

  // 5. Check for availability exceptions
  const exception = await prisma.availabilityException.findFirst({
    where: {
      physiotherapistId,
      date: {
        gte: new Date(scheduledStart.setHours(0, 0, 0, 0)),
        lt: new Date(scheduledStart.setHours(23, 59, 59, 999)),
      },
      isActive: true,
      OR: [
        { startTime: null, endTime: null }, // Full day exception
        {
          AND: [
            { startTime: { lte: endTime } },
            { endTime: { gte: startTime } },
          ],
        },
      ],
    },
  });

  if (exception) {
    reasons.push("Physiotherapist has an availability exception at the requested time");
  }

  // 6. Check for conflicting bookings
  const conflictingBooking = await prisma.booking.findFirst({
    where: {
      physiotherapistId,
      status: { in: ["REQUESTED", "ACCEPTED", "CONFIRMED"] },
      OR: [
        {
          AND: [
            { scheduledStart: { lt: scheduledEnd } },
            { scheduledEnd: { gt: scheduledStart } },
          ],
        },
      ],
    },
  });

  if (conflictingBooking) {
    reasons.push("Physiotherapist has a conflicting booking at the requested time");
  }

  const eligible = reasons.length === 0;

  return {
    physiotherapistId,
    eligible,
    reasons,
    distanceKm: serviceAreaMatch.distanceKm,
    estimatedTravelMinutes: serviceAreaMatch.distanceKm
      ? estimateTravelTime(serviceAreaMatch.distanceKm)
      : undefined,
  };
}

/**
 * Find all eligible physiotherapists for a home visit request
 */
export async function findEligiblePhysiotherapists(
  query: FindEligibleProvidersQuery,
  reqUser?: { sub: string; role: string; clinicId: string | null }
): Promise<{
  providers: EligibleProviderOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const { serviceId, patientAddressId, scheduledStart, durationMinutes, page, limit } = query;

  // Verify service exists and is a home visit service
  const service = await prisma.service.findUnique({
    where: { id: serviceId },
    select: { id: true, visitType: true, isActive: true },
  });

  if (!service) {
    throw ApiError.notFound("SERVICE_NOT_FOUND", "Service not found");
  }

  if (!service.isActive) {
    throw ApiError.badRequest("SERVICE_INACTIVE", "Service is not active");
  }

  if (service.visitType !== "HOME_VISIT") {
    throw ApiError.badRequest("SERVICE_NOT_SUPPORTED", "Service does not support home visits");
  }

  // Verify patient address exists
  const patientAddress = await prisma.patientAddress.findUnique({
    where: { id: patientAddressId },
    select: { id: true, patientId: true },
  });

  if (!patientAddress) {
    throw ApiError.notFound("PATIENT_ADDRESS_NOT_FOUND", "Patient address not found");
  }

  // Prevent IDOR / cross-clinic access: ownership of the address must be
  // derived from the authenticated user, never from client-supplied values.
  // - PATIENT: may only use their own address.
  // - CLINIC_ADMIN / RECEPTIONIST: may only use addresses of patients that
  //   belong to their clinic (mirrors the booking service clinic-scope rule).
  // - PLATFORM_ADMIN (and any other role): DENIED (Phase 2C A). There is no
  //   documented operational requirement to resolve arbitrary patient
  //   addresses, so an explicit service-level denial is enforced in addition
  //   to the route-level role restriction.
  if (reqUser) {
    if (reqUser.role === "PATIENT") {
      const patient = await prisma.patient.findUnique({
        where: { userId: reqUser.sub },
        select: { id: true },
      });
      if (!patient || patient.id !== patientAddress.patientId) {
        throw ApiError.forbidden("ADDRESS_ACCESS_DENIED", "You can only use your own address");
      }
    } else if (reqUser.role === "CLINIC_ADMIN" || reqUser.role === "RECEPTIONIST") {
      if (!reqUser.clinicId) {
        throw ApiError.forbidden("FORBIDDEN", "User not associated with a clinic");
      }
      const addressPatient = await prisma.patient.findUnique({
        where: { id: patientAddress.patientId },
        select: { clinicId: true },
      });
      if (!addressPatient || addressPatient.clinicId !== reqUser.clinicId) {
        throw ApiError.forbidden("FORBIDDEN", "Address not in your clinic");
      }
    } else {
      throw ApiError.forbidden("FORBIDDEN", "Role not authorized to resolve patient addresses");
    }
  }

  // Get all physiotherapists who offer this service and are active/verified
  const physiotherapistServices = await prisma.physiotherapistService.findMany({
    where: {
      serviceId,
      isActive: true,
      physiotherapist: {
        isActive: true,
        verificationStatus: "VERIFIED",
        user: { accountStatus: "ACTIVE" },
      },
    },
    include: {
      physiotherapist: {
        include: {
          user: { select: { id: true, name: true, email: true, phone: true } },
        },
      },
    },
  });

  const physiotherapistIds = physiotherapistServices.map((ps) => ps.physiotherapistId);

  if (physiotherapistIds.length === 0) {
    return {
      providers: [],
      total: 0,
      page,
      limit,
      totalPages: 0,
    };
  }

  // Check eligibility for each physiotherapist
  const scheduledStartDate = new Date(scheduledStart);
  const eligibilityChecks = await Promise.all(
    physiotherapistIds.map((id) =>
      checkPhysiotherapistEligibility(id, serviceId, patientAddressId, scheduledStartDate, durationMinutes)
    )
  );

  const eligiblePhysiotherapistIds = eligibilityChecks
    .filter((check) => check.eligible)
    .map((check) => check.physiotherapistId);

  // Get full details for eligible providers including service areas
  const providers = await prisma.physiotherapist.findMany({
    where: {
      id: { in: eligiblePhysiotherapistIds },
    },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
      serviceAreas: {
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          city: true,
          state: true,
          postalCode: true,
          latitude: true,
          longitude: true,
          radiusKm: true,
        },
      },
      services: {
        where: { serviceId, isActive: true },
        include: {
          service: { select: { id: true, name: true, visitType: true } },
        },
      },
    },
  });

  // Enrich with distance/travel info
  const enrichedProviders: EligibleProviderOutput[] = providers.map((provider) => {
    const check = eligibilityChecks.find((c) => c.physiotherapistId === provider.id);
    return {
      id: provider.id,
      displayName: provider.displayName,
      user: provider.user,
      serviceAreas: provider.serviceAreas,
      services: provider.services,
      distanceKm: check?.distanceKm,
      estimatedTravelMinutes: check?.estimatedTravelMinutes,
    };
  });

  // Sort by distance (closest first) then by display name
  enrichedProviders.sort((a, b) => {
    if (a.distanceKm !== undefined && b.distanceKm !== undefined) {
      return a.distanceKm - b.distanceKm;
    }
    if (a.distanceKm !== undefined) return -1;
    if (b.distanceKm !== undefined) return 1;
    return a.displayName.localeCompare(b.displayName);
  });

  // Apply pagination
  const total = enrichedProviders.length;
  const skip = (page - 1) * limit;
  const paginatedProviders = enrichedProviders.slice(skip, skip + limit);

  return {
    providers: paginatedProviders,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

function getDayOfWeek(date: Date): DayOfWeek {
  const days: DayOfWeek[] = [
    "SUNDAY",
    "MONDAY",
    "TUESDAY",
    "WEDNESDAY",
    "THURSDAY",
    "FRIDAY",
    "SATURDAY",
  ];
  return days[date.getDay()];
}