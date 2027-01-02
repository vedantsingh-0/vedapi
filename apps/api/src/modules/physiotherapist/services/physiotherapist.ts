import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type {
  UpdatePhysiotherapistProfileInput,
  AdminReviewVerificationInput,
  ListPhysiotherapistsQuery,
} from "../schemas/physiotherapist.js";

export interface PhysiotherapistProfile {
  id: string;
  clinicId: string | null;
  userId: string;
  displayName: string;
  bio: string | null;
  qualification: string | null;
  institution: string | null;
  graduationYear: number | null;
  yearsOfExperience: number | null;
  specialization: string | null;
  licenseNumber: string | null;
  consultationDescription: string | null;
  avatarUrl: string | null;
  verificationStatus: "PENDING" | "VERIFIED" | "REJECTED";
  verificationNotes: string | null;
  verifiedAt: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  user: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    role: string;
    accountStatus: string;
  };
}

async function getPhysiotherapistByUserId(
  userId: string,
): Promise<PhysiotherapistProfile | null> {
  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { userId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          accountStatus: true,
        },
      },
    },
  });

  if (!physiotherapist) return null;

  return {
    ...physiotherapist,
    yearsOfExperience: physiotherapist.yearsOfExperience ?? 0,
    user: physiotherapist.user,
  };
}

async function getPhysiotherapistById(
  physioId: string,
): Promise<PhysiotherapistProfile | null> {
  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { id: physioId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          accountStatus: true,
        },
      },
    },
  });

  if (!physiotherapist) return null;

  return {
    ...physiotherapist,
    yearsOfExperience: physiotherapist.yearsOfExperience ?? 0,
    user: physiotherapist.user,
  };
}

function ensurePhysiotherapistOwnership(
  reqUser: { sub: string; role: string; clinicId: string | null },
  physiotherapist: PhysiotherapistProfile,
): void {
  const { sub: userId, role, clinicId } = reqUser;

  if (role === "PHYSIOTHERAPIST") {
    if (physiotherapist.userId !== userId) {
      throw ApiError.forbidden(
        "FORBIDDEN",
        "Cannot access another physiotherapist's profile",
      );
    }
    return;
  }

  if (role === "CLINIC_ADMIN" || role === "RECEPTIONIST") {
    if (!clinicId || physiotherapist.clinicId !== clinicId) {
      throw ApiError.forbidden(
        "FORBIDDEN",
        "Physiotherapist not in your clinic",
      );
    }
    return;
  }

  throw ApiError.forbidden("FORBIDDEN", "Insufficient permissions");
}

function ensureAdminCanReview(
  reqUser: { sub: string; role: string; clinicId: string | null },
  physiotherapist: PhysiotherapistProfile,
): void {
  const { role, clinicId } = reqUser;

  // PLATFORM_ADMIN can verify any physiotherapist (including independent ones with clinicId = null)
  if (role === "PLATFORM_ADMIN") {
    return;
  }

  if (role !== "CLINIC_ADMIN") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only clinic admins can review verification",
    );
  }

  // CLINIC_ADMIN can only verify physiotherapists in their clinic
  if (!clinicId || physiotherapist.clinicId !== clinicId) {
    throw ApiError.forbidden("FORBIDDEN", "Physiotherapist not in your clinic");
  }
}

export async function getMyPhysiotherapistProfile(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<PhysiotherapistProfile> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only physiotherapists can access this endpoint",
    );
  }

  const profile = await getPhysiotherapistByUserId(reqUser.sub);
  if (!profile) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist profile not found",
    );
  }

  return profile;
}

export async function updateMyPhysiotherapistProfile(
  reqUser: { sub: string; role: string; clinicId: string | null },
  input: UpdatePhysiotherapistProfileInput,
): Promise<PhysiotherapistProfile> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only physiotherapists can update their profile",
    );
  }

  const profile = await getPhysiotherapistByUserId(reqUser.sub);
  if (!profile) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist profile not found",
    );
  }

  // If already verified, only allow certain fields to be updated
  const allowedFieldsForVerified = [
    "bio",
    "consultationDescription",
    "avatarUrl",
    "specialization",
  ];
  const inputFields = Object.keys(input);

  if (profile.verificationStatus === "VERIFIED") {
    const hasRestrictedFields = inputFields.some(
      (field) => !allowedFieldsForVerified.includes(field),
    );
    if (hasRestrictedFields) {
      throw ApiError.badRequest(
        "CANNOT_UPDATE_VERIFIED_FIELDS",
        "Cannot update qualification, institution, license number, or experience after verification. Contact admin for changes.",
      );
    }
  }

  // Check license number uniqueness if being updated
  if (input.licenseNumber && input.licenseNumber !== profile.licenseNumber) {
    const existing = await prisma.physiotherapist.findUnique({
      where: { licenseNumber: input.licenseNumber },
    });
    if (existing && existing.id !== profile.id) {
      throw ApiError.conflict(
        "LICENSE_NUMBER_EXISTS",
        "License number already registered",
      );
    }
  }

  const updated = await prisma.physiotherapist.update({
    where: { id: profile.id },
    data: {
      ...input,
      // Don't allow updating verification status through this endpoint
      verificationStatus: undefined,
      verificationNotes: undefined,
      verifiedAt: undefined,
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          accountStatus: true,
        },
      },
    },
  });

  return {
    ...updated,
    yearsOfExperience: updated.yearsOfExperience ?? 0,
    user: updated.user,
  };
}

export async function submitForVerification(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<PhysiotherapistProfile> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only physiotherapists can submit for verification",
    );
  }

  const profile = await getPhysiotherapistByUserId(reqUser.sub);
  if (!profile) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist profile not found",
    );
  }

  if (profile.verificationStatus === "VERIFIED") {
    throw ApiError.badRequest(
      "ALREADY_VERIFIED",
      "Profile is already verified",
    );
  }

  // Check required fields for verification
  const requiredFields = [
    { field: "displayName", value: profile.displayName, label: "Display name" },
    {
      field: "qualification",
      value: profile.qualification,
      label: "Qualification",
    },
    { field: "institution", value: profile.institution, label: "Institution" },
    {
      field: "licenseNumber",
      value: profile.licenseNumber,
      label: "License number",
    },
  ];

  const missingFields = requiredFields
    .filter(({ value }) => !value || value.trim() === "")
    .map(({ label }) => label);

  if (missingFields.length > 0) {
    throw ApiError.badRequest(
      "MISSING_REQUIRED_FIELDS",
      `Required fields missing for verification: ${missingFields.join(", ")}`,
    );
  }

  const updated = await prisma.physiotherapist.update({
    where: { id: profile.id },
    data: {
      verificationStatus: "PENDING",
      verificationNotes: null,
      verifiedAt: null,
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          accountStatus: true,
        },
      },
    },
  });

  // Also update user account status to PENDING_VERIFICATION
  await prisma.user.update({
    where: { id: reqUser.sub },
    data: { accountStatus: "PENDING_VERIFICATION" },
  });

  return {
    ...updated,
    yearsOfExperience: updated.yearsOfExperience ?? 0,
    user: updated.user,
  };
}

export async function getPhysiotherapistByIdForAuthorized(
  physioId: string,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PhysiotherapistProfile> {
  const profile = await getPhysiotherapistById(physioId);
  if (!profile) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist not found",
    );
  }

  ensurePhysiotherapistOwnership(reqUser, profile);

  return profile;
}

export async function adminReviewVerification(
  physioId: string,
  input: AdminReviewVerificationInput,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<PhysiotherapistProfile> {
  const profile = await getPhysiotherapistById(physioId);
  if (!profile) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist not found",
    );
  }

  ensureAdminCanReview(reqUser, profile);

  const approve = input.verificationStatus === "VERIFIED";
  if (
    approve &&
    [profile.qualification, profile.institution, profile.licenseNumber].some(
      (v) => !v?.trim(),
    )
  ) {
    throw ApiError.badRequest(
      "MISSING_CREDENTIALS",
      "Qualification, institution and registration number are required.",
    );
  }
  if (
    approve &&
    (!input.documentsChecked ||
      !(await prisma.professionalDocument.count({
        where: { physiotherapistId: physioId, kind: "REGISTRATION" },
      })))
  ) {
    throw ApiError.badRequest(
      "DOCUMENT_REVIEW_REQUIRED",
      "Review the registration certificate before approving.",
    );
  }
  if (
    input.reviewedAt &&
    input.reviewedAt !== profile.updatedAt.toISOString()
  ) {
    throw ApiError.conflict(
      "PROFILE_CHANGED",
      "The application changed. Refresh and review it again.",
    );
  }
  const updated = await prisma.$transaction(async (tx) => {
    const change = await tx.physiotherapist.updateMany({
      where: {
        id: physioId,
        updatedAt: profile.updatedAt,
        clinicId: profile.clinicId,
        isActive: true,
      },
      data: {
        verificationStatus: input.verificationStatus,
        verificationNotes: input.verificationNotes?.trim() || null,
        verifiedAt: approve ? new Date() : null,
      },
    });
    if (!change.count) {
      throw ApiError.conflict(
        "PROFILE_CHANGED",
        "The application has changed or is inactive. Refresh before continuing.",
      );
    }
    const account = await tx.user.updateMany({
      where: {
        id: profile.userId,
        role: "PHYSIOTHERAPIST",
        accountStatus: { in: ["ACTIVE", "PENDING_VERIFICATION"] },
      },
      data: { accountStatus: approve ? "ACTIVE" : "PENDING_VERIFICATION" },
    });
    if (!account.count) {
      throw ApiError.conflict(
        "ACCOUNT_DISABLED",
        "The clinician account is disabled. Review cannot reactivate it.",
      );
    }
    if (!approve) {
      await tx.refreshToken.updateMany({
        where: { userId: profile.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return tx.physiotherapist.findUniqueOrThrow({
      where: { id: physioId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: true,
            accountStatus: true,
          },
        },
      },
    });
  });

  return {
    ...updated,
    yearsOfExperience: updated.yearsOfExperience ?? 0,
    user: updated.user,
  };
}

export async function listPhysiotherapists(
  query: ListPhysiotherapistsQuery,
  reqUser: { sub: string; role: string; clinicId: string | null },
): Promise<{
  physiotherapists: PhysiotherapistProfile[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const { role, clinicId: userClinicId } = reqUser;

  // PLATFORM_ADMIN can list all physiotherapists (including independent)
  // CLINIC_ADMIN can only list physiotherapists in their clinic
  if (role !== "CLINIC_ADMIN" && role !== "PLATFORM_ADMIN") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only clinic admins can list physiotherapists",
    );
  }

  const where: Prisma.PhysiotherapistWhereInput = {};

  if (query.applicant) where.id = query.applicant;
  if (query.name) {
    where.OR = [
      { displayName: { contains: query.name, mode: "insensitive" } },
      { user: { name: { contains: query.name, mode: "insensitive" } } },
    ];
  }

  // PLATFORM_ADMIN: no clinic filter unless explicitly requested
  // CLINIC_ADMIN: only see physiotherapists in their clinic
  if (role === "CLINIC_ADMIN") {
    if (!userClinicId)
      throw ApiError.forbidden(
        "FORBIDDEN",
        "No clinic is assigned to this administrator.",
      );
    if (query.clinicId) {
      if (query.clinicId !== userClinicId) {
        throw ApiError.forbidden(
          "FORBIDDEN",
          "Cannot list physiotherapists from another clinic",
        );
      }
      where.clinicId = query.clinicId;
    } else if (userClinicId) {
      where.clinicId = userClinicId;
    }
  } else if (role === "PLATFORM_ADMIN") {
    // PLATFORM_ADMIN can filter by clinicId if provided, otherwise sees all
    if (query.clinicId) {
      where.clinicId = query.clinicId;
    }
    // If no clinicId filter, sees all (including independent with clinicId = null)
  }

  if (query.verificationStatus) {
    where.verificationStatus = query.verificationStatus;
  }

  if (query.isActive !== undefined) {
    where.isActive = query.isActive;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [physiotherapists, total] = await Promise.all([
    prisma.physiotherapist.findMany({
      where,
      include: {
        documents: { select: { kind: true } },
        academicRecord:
          role === "PLATFORM_ADMIN"
            ? {
                select: {
                  reviewedAt: true,
                  passingYear: true,
                  source: true,
                  reviewer: { select: { name: true } },
                },
              }
            : false,
        _count: {
          select: {
            services: {
              where: { isActive: true, service: { isActive: true } },
            },
            serviceAreas: { where: { isActive: true } },
            availabilitySlots: { where: { isActive: true } },
          },
        },
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: true,
            accountStatus: true,
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip,
      take: limit,
    }),
    prisma.physiotherapist.count({ where }),
  ]);

  return {
    physiotherapists: physiotherapists.map((p) => ({
      ...p,
      yearsOfExperience: p.yearsOfExperience ?? 0,
      user: p.user,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}
