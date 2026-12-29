import { homeVisitZone } from "../../home-visit/services/coverage.js";
import { prisma } from "../../../db.js";
import type { BookingStatus } from "@prisma/client";
import { ApiError } from "../../../common/errors/api-error.js";
import { AuditAction, AuditOutcome } from "@prisma/client";
import {
  recordDenialAudit,
  recordPatientAudit,
  auditUnavailableError,
} from "../../audit/services/audit.js";
import type { PatientAuditEvent } from "../../audit/schemas/audit.js";
import type {
  CreatePatientInput,
  UpdatePatientInput,
  ListPatientsQuery,
  CreatePatientAddressInput,
  UpdatePatientAddressInput,
} from "../schemas/patient.js";

/**
 * Booking statuses that establish a legitimate independent-physiotherapist ↔
 * patient relationship for record access. Single source of truth used by BOTH
 * ensurePatientAccess() (single-record) and listPatients() (list scoping) so the
 * two paths cannot drift apart.
 *
 * Excluded (never grant access): DECLINED, CANCELLED, EXPIRED — the care
 * relationship never materialized or was explicitly ended.
 */
const LINKED_BOOKING_STATUSES: BookingStatus[] = [
  "REQUESTED",
  "ACCEPTED",
  "CONFIRMED",
  "COMPLETED",
  "NO_SHOW",
  "RESCHEDULED",
];

export interface PatientWithAddresses {
  id: string;
  clinicId: string | null;
  userId: string | null;
  firstName: string;
  lastName: string;
  dateOfBirth: Date | null;
  gender: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  medicalHistory: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  addresses: PatientAddress[];
}

export interface PatientAddress {
  id: string;
  patientId: string;
  label: string;
  addressLine1: string;
  addressLine2: string | null;
  locality: string | null;
  homeVisitSupported: boolean;
  city: string;
  state: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function withCoverage(address: Omit<PatientAddress, "homeVisitSupported">): PatientAddress {
  return { ...address, homeVisitSupported: homeVisitZone(address) !== null };
}

async function getPatientWithAddresses(patientId: string): Promise<PatientWithAddresses | null> {
  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    include: {
      addresses: {
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      },
    },
  });

  if (!patient) return null;

  return {
    ...patient,
    addresses: patient.addresses.map(withCoverage),
  };
}

async function ensurePatientAccess(
  reqUser: { sub: string; role: string; clinicId: string | null },
  patient: PatientWithAddresses,
): Promise<void> {
  const { sub: userId, role, clinicId } = reqUser;

  if (role === "PATIENT") {
    if (patient.userId !== userId) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot access another patient's record");
    }
    return;
  }

  if (role === "CLINIC_ADMIN" || role === "RECEPTIONIST") {
    if (!clinicId || patient.clinicId !== clinicId) {
      throw ApiError.forbidden("FORBIDDEN", "Patient not in your clinic");
    }
    return;
  }

  if (role === "PHYSIOTHERAPIST") {
    // Clinic-affiliated physiotherapist: strict clinic scoping.
    if (clinicId) {
      if (patient.clinicId !== clinicId) {
        throw ApiError.forbidden("FORBIDDEN", "Patient not in your clinic");
      }
      return;
    }

    // Independent physiotherapist (clinicId === null): access is permitted ONLY
    // when an existing booking links this physiotherapist to the patient.
    // A null clinicId must NEVER grant broad patient access.
    const physiotherapist = await prisma.physiotherapist.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!physiotherapist) {
      throw ApiError.forbidden("FORBIDDEN", "Physiotherapist profile not found");
    }

    const linkedBooking = await prisma.booking.findFirst({
      where: {
        physiotherapistId: physiotherapist.id,
        patientId: patient.id,
        status: { in: LINKED_BOOKING_STATUSES },
      },
      select: { id: true },
    });
    if (!linkedBooking) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot access an unrelated patient's record");
    }
    return;
  }

  // PLATFORM_ADMIN (and any other role): patient record access requires audit
  // logging, which is not yet implemented. Deny until then.
  if (role === "PLATFORM_ADMIN") {
    // Best-effort denial audit; failure never grants access (we always throw).
    void recordDenialAudit({
      actorUserId: userId,
      actorRole: role,
      action: AuditAction.PATIENT_ACCESS_DENIED,
      resourceType: "Patient",
      resourceId: patient.id,
      clinicId: patient.clinicId,
      requestId: null,
      reason: null,
    }).catch(() => undefined);
  }
  throw ApiError.forbidden("FORBIDDEN", "Insufficient permissions");
}

export async function createPatient(
  input: CreatePatientInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientWithAddresses> {
  const { clinicId: inputClinicId, ...data } = input;

  let clinicId: string | null = null;

  if (reqUser.role === "PATIENT") {
    clinicId = null;
  } else if (reqUser.role === "CLINIC_ADMIN" || reqUser.role === "RECEPTIONIST") {
    if (!inputClinicId) {
      throw ApiError.badRequest("CLINIC_REQUIRED", "Clinic ID is required");
    }
    if (inputClinicId !== reqUser.clinicId) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot create patient for another clinic");
    }
    clinicId = inputClinicId;
  } else if (reqUser.role === "PHYSIOTHERAPIST") {
    // A physiotherapist may only create patients within their own clinic.
    // Reject any supplied foreign clinicId; an independent physiotherapist
    // (clinicId === null) creates a patient with no clinic.
    if (inputClinicId && inputClinicId !== reqUser.clinicId) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot create patient for another clinic");
    }
    clinicId = reqUser.clinicId ?? null;
  } else {
    // PLATFORM_ADMIN (and any other role): patient creation policy is not yet
    // defined and requires audit logging. Deny until implemented.
    if (reqUser.role === "PLATFORM_ADMIN") {
      void recordDenialAudit({
        actorUserId: reqUser.sub,
        actorRole: reqUser.role,
        action: AuditAction.PATIENT_ACCESS_DENIED,
        resourceType: "Patient",
        resourceId: null,
        clinicId: reqUser.clinicId,
        requestId: null,
        reason: null,
      }).catch(() => undefined);
    }
    throw ApiError.forbidden("FORBIDDEN", "Insufficient permissions");
  }

  if (data.email) {
    const existingEmail = await prisma.patient.findUnique({ where: { email: data.email } });
    if (existingEmail) {
      throw ApiError.conflict("EMAIL_EXISTS", "Email already in use");
    }
  }

  if (data.phone) {
    const existingPhone = await prisma.patient.findFirst({ where: { phone: data.phone } });
    if (existingPhone) {
      throw ApiError.conflict("PHONE_EXISTS", "Phone number already in use");
    }
  }

  const patient = await prisma.patient.create({
    data: {
      ...data,
      dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
      clinicId,
      userId: reqUser.role === "PATIENT" ? reqUser.sub : undefined,
    },
    include: {
      addresses: true,
    },
  });

  return {
    ...patient,
    addresses: patient.addresses.map(withCoverage),
  };
}

export async function getPatientById(
  patientId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientWithAddresses> {
  const patient = await getPatientWithAddresses(patientId);
  if (!patient) {
    throw ApiError.notFound("PATIENT_NOT_FOUND", "Patient not found");
  }

  await ensurePatientAccess(reqUser, patient);
  return patient;
}

/**
 * Persist a fail-closed SUCCESS audit row for a privileged patient-data read.
 *
 * Called with the SAME data the caller is about to return, but the write is a
 * single atomic INSERT on the top-level client. If it throws, the caller must
 * NOT return patient data: it surfaces auditUnavailableError() (503). This is
 * the fail-closed guarantee - a successful read never escapes without a
 * committed audit row.
 *
 * Only allow-listed, non-PII fields are recorded (see toRow()). The actor's
 * role is narrowed to the audit union; the request correlation id is threaded
 * through so a row can be attributed to one request without global counts.
 */
async function recordPrivilegedReadAudit(
  reqUser: { sub: string; role: string; clinicId: string | null },
  patient: { id: string; clinicId: string | null },
  requestId: string | null
): Promise<void> {
  const event: PatientAuditEvent = {
    actorUserId: reqUser.sub,
    actorRole: reqUser.role as PatientAuditEvent["actorRole"],
    action: AuditAction.PATIENT_VIEW,
    outcome: AuditOutcome.SUCCESS,
    resourceType: "Patient",
    resourceId: patient.id,
    clinicId: patient.clinicId,
    requestId,
    reason: null,
  };
  // A lone create auto-commits atomically; awaiting it means the row is durable
  // before this resolves. On failure the exception propagates to the caller.
  await recordPatientAudit(prisma, event);
}

/**
 * Fail-closed, audited single-patient read for the GET /:id route.
 *
 * Authorization is identical to getPatientById (patient-self, clinic staff,
 * clinic-affiliated physiotherapist, and booking-linked independent
 * physiotherapist). PLATFORM_ADMIN and any other role remain DENIED.
 *
 * Audit policy (Phase 2C Stage B1): a read performed by anyone OTHER than the
 * patient themself is privileged access to another person's PHI and MUST be
 * durably audited before the data is returned. A patient reading their OWN
 * record is the data subject accessing their own data and is intentionally NOT
 * audited (consistent with the Phase 2B policy pinned by the audit tests).
 *
 * Fail-closed: the audit row is written and awaited BEFORE the patient record
 * is returned. If the audit write fails, no patient PII is returned - the
 * request fails with 503 AUDIT_UNAVAILABLE.
 */
export async function getPatientRecordForView(
  patientId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
  requestId: string | null
): Promise<PatientWithAddresses> {
  // Authorization first: an unauthorized caller is rejected (403) before any
  // audit/return path, and PLATFORM_ADMIN denial-audit still fires inside
  // ensurePatientAccess. No patient data has been produced yet.
  const patient = await getPatientById(patientId, reqUser);

  // Patient self-access is the data subject reading their own record - not
  // audited (preserves existing behavior/tests). All other authorized roles
  // are privileged reads of another person's PHI and must be audited.
  if (reqUser.role !== "PATIENT") {
    try {
      await recordPrivilegedReadAudit(reqUser, patient, requestId);
    } catch {
      // Fail-closed: never return patient PII if the required audit row could
      // not be committed. Do NOT log patient identifiers here.
      throw auditUnavailableError();
    }
  }

  return patient;
}

export async function updatePatient(
  patientId: string,
  input: UpdatePatientInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientWithAddresses> {
  const patient = await getPatientById(patientId, reqUser);

  const data = input;

  if (data.email && data.email !== patient.email) {
    const existingEmail = await prisma.patient.findUnique({ where: { email: data.email } });
    if (existingEmail) {
      throw ApiError.conflict("EMAIL_EXISTS", "Email already in use");
    }
  }

  if (data.phone && data.phone !== patient.phone) {
    const existingPhone = await prisma.patient.findFirst({ where: { phone: data.phone } });
    if (existingPhone) {
      throw ApiError.conflict("PHONE_EXISTS", "Phone number already in use");
    }
  }

  const updated = await prisma.patient.update({
    where: { id: patientId },
    data: {
      ...data,
      dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : undefined,
    },
    include: {
      addresses: {
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      },
    },
  });

  return {
    ...updated,
    addresses: updated.addresses.map(withCoverage),
  };
}

export async function archivePatient(
  patientId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientWithAddresses> {
  await getPatientById(patientId, reqUser);

  const updated = await prisma.patient.update({
    where: { id: patientId },
    data: { isActive: false },
    include: {
      addresses: {
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      },
    },
  });

  return {
    ...updated,
    addresses: updated.addresses.map(withCoverage),
  };
}
export interface ListPatientsResult {
  patients: PatientWithAddresses[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
export async function listPatients(
  query: ListPatientsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<ListPatientsResult> {
  const { name, phone, email, isActive, clinicId: queryClinicId } = query;
  // The `validate` middleware parses but does not write parsed values back to
  // req.query, so page/limit arrive as raw strings (or undefined). Coerce to
  // numbers here, matching the schema's z.coerce.number() + defaults, so Prisma
  // always receives integers.
  const page = Number(query.page) > 0 ? Math.floor(Number(query.page)) : 1;
  const limit =
    Number(query.limit) > 0 ? Math.min(Math.floor(Number(query.limit)), 100) : 20;
  const skip = (page - 1) * limit;

  const where: Record<string, unknown> = {};

  if (reqUser.role === "PATIENT") {
    where.userId = reqUser.sub;
  } else if (reqUser.role === "CLINIC_ADMIN" || reqUser.role === "RECEPTIONIST") {
    where.clinicId = reqUser.clinicId;
  } else if (reqUser.role === "PHYSIOTHERAPIST") {
    if (reqUser.clinicId) {
      // Clinic-affiliated physiotherapist: clinic-scoped only.
      where.clinicId = reqUser.clinicId;
    } else {
      // Independent physiotherapist (clinicId === null): only patients linked
      // to this physiotherapist through an existing booking. Never leave the
      // query unfiltered because the caller has no clinic.
      const physiotherapist = await prisma.physiotherapist.findUnique({
        where: { userId: reqUser.sub },
        select: { id: true },
      });
      const linkedPatientIds = physiotherapist
        ? (
            await prisma.booking.findMany({
              where: {
                physiotherapistId: physiotherapist.id,
                status: { in: LINKED_BOOKING_STATUSES },
              },
              select: { patientId: true },
              distinct: ["patientId"],
            })
          ).map((b) => b.patientId)
        : [];
      where.id = { in: linkedPatientIds };
    }
  } else {
    // PLATFORM_ADMIN (and any other role): an unrestricted patient list requires
    // audit logging, which is not yet implemented. Deny until then so a role
    // can never fall through to an unfiltered query.
    if (reqUser.role === "PLATFORM_ADMIN") {
      void recordDenialAudit({
        actorUserId: reqUser.sub,
        actorRole: reqUser.role,
        action: AuditAction.PATIENT_LIST,
        resourceType: "Patient",
        resourceId: null,
        clinicId: null,
        requestId: null,
        reason: null,
      }).catch(() => undefined);
    }
    throw ApiError.forbidden("FORBIDDEN", "Insufficient permissions");
  }

  if (name) {
    where.OR = [
      { firstName: { contains: name, mode: "insensitive" } },
      { lastName: { contains: name, mode: "insensitive" } },
    ];
  }

  if (phone) {
    where.phone = { contains: phone };
  }

  if (email) {
    where.email = { contains: email, mode: "insensitive" };
  }

  if (isActive !== undefined) {
    where.isActive = isActive;
  }

  if (queryClinicId && (reqUser.role === "CLINIC_ADMIN" || reqUser.role === "RECEPTIONIST")) {
    if (queryClinicId !== reqUser.clinicId) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot query another clinic's patients");
    }
    where.clinicId = queryClinicId;
  }

  const [patients, total] = await Promise.all([
    prisma.patient.findMany({
      where,
      include: {
        addresses: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.patient.count({ where }),
  ]);

  return {
    patients: patients.map((p) => ({ ...p, addresses: p.addresses.map(withCoverage) })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function addPatientAddress(
  patientId: string,
  input: CreatePatientAddressInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientAddress> {
  await getPatientById(patientId, reqUser);

  if (input.isDefault) {
    await prisma.patientAddress.updateMany({
      where: { patientId, isDefault: true },
      data: { isDefault: false },
    });
  }

  const address = await prisma.patientAddress.create({
    data: {
      ...input,
      patientId,
    },
  });

  return withCoverage(address);
}

// Bookings reference the live address row. A change must not silently reroute a visit.
async function ensureAddressNotInUse(patientId: string, patientAddressId: string) {
  const active = await prisma.booking.findFirst({
    where: { patientId, patientAddressId, status: { in: ["REQUESTED","ACCEPTED","CONFIRMED","RESCHEDULED"] } },
    select: { id: true },
  });
  if (active) throw ApiError.conflict("ADDRESS_IN_USE", "This address is used by an active visit. Add a new address instead.");
}

export async function updatePatientAddress(
  patientId: string,
  addressId: string,
  input: UpdatePatientAddressInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientAddress> {
  await getPatientById(patientId, reqUser);

  const existingAddress = await prisma.patientAddress.findUnique({
    where: { id: addressId },
  });

  if (!existingAddress || existingAddress.patientId !== patientId) {
    throw ApiError.notFound("ADDRESS_NOT_FOUND", "Address not found");
  }

  if (Object.keys(input).some(k => k !== "isDefault")) {
    await ensureAddressNotInUse(patientId, addressId);
  }

  if (input.isDefault) {
    await prisma.patientAddress.updateMany({
      where: { patientId, isDefault: true, id: { not: addressId } },
      data: { isDefault: false },
    });
  }

  const updated = await prisma.patientAddress.update({
    where: { id: addressId },
    data: input,
  });

  return withCoverage(updated);
}

export async function deletePatientAddress(
  patientId: string,
  addressId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<void> {
  await getPatientById(patientId, reqUser);

  const existingAddress = await prisma.patientAddress.findUnique({
    where: { id: addressId },
  });

  if (!existingAddress || existingAddress.patientId !== patientId) {
    throw ApiError.notFound("ADDRESS_NOT_FOUND", "Address not found");
  }

  await ensureAddressNotInUse(patientId, addressId);
  await prisma.patientAddress.delete({
    where: { id: addressId },
  });
}

export async function setDefaultPatientAddress(
  patientId: string,
  addressId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientAddress> {
  await getPatientById(patientId, reqUser);

  const existingAddress = await prisma.patientAddress.findUnique({
    where: { id: addressId },
  });

  if (!existingAddress || existingAddress.patientId !== patientId) {
    throw ApiError.notFound("ADDRESS_NOT_FOUND", "Address not found");
  }

  await prisma.patientAddress.updateMany({
    where: { patientId, isDefault: true },
    data: { isDefault: false },
  });

  const updated = await prisma.patientAddress.update({
    where: { id: addressId },
    data: { isDefault: true },
  });

  return withCoverage(updated);
}