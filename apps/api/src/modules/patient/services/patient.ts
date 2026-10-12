import { prisma } from "../../../db.js";
import type { BookingStatus } from "@prisma/client";
import { ApiError } from "../../../common/errors/api-error.js";
import { AuditAction } from "@prisma/client";
import { recordDenialAudit } from "../../audit/services/audit.js";
import {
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
  city: string;
  state: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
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
    addresses: patient.addresses,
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
    addresses: patient.addresses,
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
    addresses: updated.addresses,
  };
}

export async function archivePatient(
  patientId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PatientWithAddresses> {
  const patient = await getPatientById(patientId, reqUser);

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
    addresses: updated.addresses,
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
    patients: patients.map((p) => ({ ...p, addresses: p.addresses })),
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

  return address;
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

  return updated;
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

  return updated;
}