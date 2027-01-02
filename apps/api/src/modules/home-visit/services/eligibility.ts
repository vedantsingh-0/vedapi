import {
  openingsFor,
  publicProfile,
  profileFields,
} from "../../availability/services/discovery.js";
import { occupiedStatuses } from "../../booking/services/occupied.js";
import { requireHomeVisitZone } from "./coverage.js";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { indiaDay, indiaTime } from "../../availability/services/india-time.js";
import { checkAvailability } from "../../availability/services/availability.js";
import type { FindEligibleProvidersQuery } from "../schemas/home-visit.js";

export interface EligibleProviderOutput {
  id: string;
  displayName: string;
  availableTimes?: string[];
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
  lon2: number,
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
  physiotherapistId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<{ match: boolean; serviceAreaId?: string; distanceKm?: number }> {
  const address = await db.patientAddress.findUnique({
    where: { id: patientAddressId },
    select: addressFields,
  });
  if (!address)
    throw ApiError.notFound(
      "PATIENT_ADDRESS_NOT_FOUND",
      "Patient address not found",
    );
  const areas = await db.serviceArea.findMany({
    where: { physiotherapistId, isActive: true },
    select: areaFields,
  });
  return matchArea(address, areas);
}

const addressFields = {
  id: true,
  patientId: true,
  city: true,
  state: true,
  locality: true,
  postalCode: true,
  latitude: true,
  longitude: true,
} as const;
const areaFields = {
  id: true,
  physiotherapistId: true,
  name: true,
  city: true,
  state: true,
  postalCode: true,
  latitude: true,
  longitude: true,
  radiusKm: true,
} as const;
type Address = {
  city: string;
  state: string;
  locality: string | null;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
};
type Area = {
  id: string;
  name: string;
  city: string;
  state: string;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusKm: number;
};
export function matchArea(
  patientAddress: Address,
  serviceAreas: Area[],
): { match: boolean; serviceAreaId?: string; distanceKm?: number } {
  const zone = requireHomeVisitZone(patientAddress);
  // The pilot zone validator accepts UP, U.P. and Uttar Pradesh. Use the
  // same region aliases when comparing saved areas so an approved address
  // does not disappear from a search just because its state was abbreviated.
  const region = (state: string) =>
    state
      .toLowerCase()
      .replace(/[\s.-]+/g, "")
      .replace(/^up$/, "uttarpradesh");
  const allowed = serviceAreas.filter(
    (area) =>
      !area.name.startsWith("Varanasi: ") || area.name === "Varanasi: " + zone,
  );
  if (allowed.length === 0) {
    return { match: false };
  }

  // First, try coordinate-based matching if both have coordinates
  if (patientAddress.latitude !== null && patientAddress.longitude !== null) {
    for (const area of allowed) {
      if (area.latitude !== null && area.longitude !== null) {
        const distance = calculateDistance(
          patientAddress.latitude,
          patientAddress.longitude,
          area.latitude,
          area.longitude,
        );
        if (distance <= area.radiusKm) {
          return { match: true, serviceAreaId: area.id, distanceKm: distance };
        }
      }
    }
  }

  // Fallback to city/state/postalCode matching
  for (const area of allowed) {
    // Match by city and state (case-insensitive)
    if (
      area.city.trim().toLowerCase() ===
        patientAddress.city.trim().toLowerCase() &&
      region(area.state) === region(patientAddress.state)
    ) {
      // Do not turn a radius or postal-code restriction into city-wide coverage.
      if (
        patientAddress.latitude !== null &&
        patientAddress.longitude !== null &&
        area.latitude !== null &&
        area.longitude !== null
      )
        continue;
      if (area.postalCode && area.postalCode !== patientAddress.postalCode)
        continue;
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
  durationMinutes: number,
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
    return {
      physiotherapistId,
      eligible: false,
      reasons: ["Physiotherapist not found"],
    };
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
  const physiotherapistService = await prisma.physiotherapistService.findUnique(
    {
      where: {
        physiotherapistId_serviceId: {
          physiotherapistId,
          serviceId,
        },
      },
      select: { isActive: true },
    },
  );

  if (!physiotherapistService || !physiotherapistService.isActive) {
    reasons.push("Physiotherapist does not offer the requested service");
  }

  // 3. Check service area match
  const serviceAreaMatch = await checkServiceAreaMatch(
    patientAddressId,
    physiotherapistId,
  );
  if (!serviceAreaMatch.match) {
    reasons.push("Patient address is outside physiotherapist's service area");
  }

  // Never mutate scheduledStart: discovery checks multiple providers in parallel.
  const scheduledEnd = new Date(
    scheduledStart.getTime() + durationMinutes * 60000,
  );
  const { available } = await checkAvailability(
    {
      date: indiaDay(scheduledStart),
      startTime: indiaTime(scheduledStart),
      durationMinutes,
    },
    physiotherapistId,
  );
  if (!available)
    reasons.push("Physiotherapist is not available at the requested time");

  // 6. Check for conflicting bookings
  const conflictingBooking = await prisma.booking.findFirst({
    where: {
      physiotherapistId,
      status: { in: occupiedStatuses },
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
    reasons.push(
      "Physiotherapist has a conflicting booking at the requested time",
    );
  }

  const call = await prisma.introCall.findFirst({
    where: {
      physiotherapistId,
      status: "CONFIRMED",
      preferredAt: {
        gt: new Date(+scheduledStart - 1800000),
        lt: scheduledEnd,
      },
    },
    select: { id: true },
  });
  if (call) reasons.push("Physiotherapist has an overlapping confirmed call");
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
  reqUser?: { sub: string; role: string; clinicId: string | null },
): Promise<{
  providers: EligibleProviderOutput[];
  alternatives?: EligibleProviderOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const {
    serviceId,
    patientAddressId,
    scheduledStart,
    durationMinutes,
    page,
    limit,
  } = query;
  if (new Date(scheduledStart).getTime() <= Date.now()) {
    throw ApiError.badRequest(
      "INVALID_DATE",
      "Choose a future appointment time",
    );
  }

  const start = new Date(scheduledStart);
  if (
    start.getUTCSeconds() ||
    start.getUTCMilliseconds() ||
    indiaDay(start) !== indiaDay(new Date(+start + durationMinutes * 60000))
  )
    throw ApiError.badRequest("INVALID_DATE", "Choose a time within one day.");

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
    throw ApiError.badRequest(
      "SERVICE_NOT_SUPPORTED",
      "Service does not support home visits",
    );
  }

  // Verify patient address exists
  const patientAddress = await prisma.patientAddress.findUnique({
    where: { id: patientAddressId },
    select: addressFields,
  });

  if (!patientAddress) {
    throw ApiError.notFound(
      "PATIENT_ADDRESS_NOT_FOUND",
      "Patient address not found",
    );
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
        throw ApiError.forbidden(
          "ADDRESS_ACCESS_DENIED",
          "You can only use your own address",
        );
      }
    } else if (
      reqUser.role === "CLINIC_ADMIN" ||
      reqUser.role === "RECEPTIONIST"
    ) {
      if (!reqUser.clinicId) {
        throw ApiError.forbidden(
          "FORBIDDEN",
          "User not associated with a clinic",
        );
      }
      const addressPatient = await prisma.patient.findUnique({
        where: { id: patientAddress.patientId },
        select: { clinicId: true },
      });
      if (!addressPatient || addressPatient.clinicId !== reqUser.clinicId) {
        throw ApiError.forbidden("FORBIDDEN", "Address not in your clinic");
      }
    } else {
      throw ApiError.forbidden(
        "FORBIDDEN",
        "Role not authorized to resolve patient addresses",
      );
    }
  }

  requireHomeVisitZone(patientAddress);

  const candidates = await prisma.physiotherapist.findMany({
    where: {
      isActive: true,
      verificationStatus: "VERIFIED",
      user: { accountStatus: "ACTIVE", role: "PHYSIOTHERAPIST" },
      services: { some: { serviceId, isActive: true } },
    },
    select: profileFields,
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
  });
  const requested = new Date(scheduledStart);
  const enrichedProviders: EligibleProviderOutput[] = [];
  const alternatives: EligibleProviderOutput[] = [];
  const areas = await prisma.serviceArea.findMany({
    where: {
      physiotherapistId: { in: candidates.map((p) => p.id) },
      isActive: true,
    },
    select: areaFields,
  });
  const byProvider = new Map<string, Area[]>();
  for (const area of areas) {
    const list = byProvider.get(area.physiotherapistId);
    if (list) list.push(area);
    else byProvider.set(area.physiotherapistId, [area]);
  }
  const covered = candidates
    .map((p) => ({
      p,
      area: matchArea(patientAddress, byProvider.get(p.id) ?? []),
    }))
    .filter((row) => row.area.match);
  const days = await openingsFor(
    covered.map((row) => row.p.id),
    requested,
    durationMinutes,
  );
  for (const { p, area } of covered) {
    const day = days.get(p.id)!;
    const provider = {
      ...publicProfile(p),
      ...(query.includeTimes === "true" && {
        availableTimes: day.availableTimes,
      }),
      distanceKm: area.distanceKm,
      estimatedTravelMinutes: area.distanceKm
        ? estimateTravelTime(area.distanceKm)
        : undefined,
    };
    if (day.available) enrichedProviders.push(provider);
    else if (provider.availableTimes?.length) alternatives.push(provider);
  }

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
    ...(query.includeTimes === "true" && {
      alternatives: alternatives.slice(0, limit),
    }),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}
