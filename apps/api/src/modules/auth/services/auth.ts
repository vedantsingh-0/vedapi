import {
  encryptDocuments,
  sealAcademicRoll,
} from "../../physiotherapist/documents.js";
import type { User, Prisma } from "@prisma/client";
import { checkPhone, consumePhone } from "./firebase.js";
import { checkCode, consumeCode } from "./verification.js";
import { randomUUID } from "node:crypto";
import { prisma } from "../../../db.js";
import type { AccessTokenPayload } from "../utils/tokens.js";
import {
  generateAccessToken,
  generateRefreshToken,
  createRefreshTokenRecord,
  validateRefreshToken,
  revokeRefreshToken,
  revokeAllUserRefreshTokens,
} from "../utils/tokens.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type {
  RegisterInput,
  LoginInput,
  PhoneLoginInput,
  EmailLoginInput,
} from "../schemas/auth.js";

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface UserWithProfile {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  role: string;
  clinicId: string | null;
  accountStatus: string;
  patient?: { id: string } | null;
  physiotherapist?: {
    id: string;
    verificationStatus: string;
    licenseNumber?: string | null;
  } | null;
}

async function findAccount({
  email,
  phone,
}: Pick<LoginInput, "email" | "phone">) {
  return prisma.user.findUnique({
    where: phone ? { phone, phoneVerified: { not: null } } : { email },
    include: {
      patient: { select: { id: true } },
      physiotherapist: {
        select: {
          id: true,
          verificationStatus: true,
          isActive: true,
          licenseNumber: true,
        },
      },
    },
  });
}

export async function register(
  input: RegisterInput,
  userAgent?: string,
  ipAddress?: string,
): Promise<{ user: UserWithProfile; tokens: AuthTokens | null }> {
  const { name, email, phone, password, role: inputRole, clinicId } = input;
  const role = inputRole as string;

  const proof = phone
    ? await checkPhone(phone, input.firebaseIdToken)
    : await checkCode(email!, input.emailCode);
  const existingUser =
    email &&
    (await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    }));
  if (existingUser) {
    throw ApiError.conflict("EMAIL_EXISTS", "Email already registered");
  }

  if (phone) {
    const existingPhone = await prisma.user.findUnique({ where: { phone } });
    if (existingPhone) {
      throw ApiError.conflict(
        "PHONE_EXISTS",
        "Phone number already registered",
      );
    }
  }

  if (role === "CLINIC_ADMIN") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot self-register as CLINIC_ADMIN",
    );
  }

  if (role !== "PATIENT" && role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Staff accounts cannot be self-registered.",
    );
  }

  if (clinicId) {
    const clinic = await prisma.clinic.findUnique({ where: { id: clinicId } });
    if (!clinic || !clinic.isActive) {
      throw ApiError.notFound(
        "CLINIC_NOT_FOUND",
        "Clinic not found or inactive",
      );
    }
  }

  const passwordHash = await hashPassword(password);

  let referredById: string | undefined;
  if (input.referralCode) {
    if (role !== "PATIENT")
      throw ApiError.badRequest(
        "INVALID_REFERRAL",
        "Referral codes are for patient accounts.",
      );
    const referrer = await prisma.patient.findFirst({
      where: {
        referralCode: input.referralCode.trim().toUpperCase(),
        isActive: true,
        user: { accountStatus: "ACTIVE", role: "PATIENT" },
      },
      select: { id: true },
    });
    if (!referrer)
      throw ApiError.badRequest(
        "INVALID_REFERRAL",
        "Check the referral code or leave it blank.",
      );
    referredById = referrer.id;
  }

  const profileId = "c" + randomUUID().replace(/-/g, "");
  // Create the account, profile, and referral together or not at all.
  const user = await prisma.$transaction(async (tx) => {
    if ("expiresAt" in proof) await consumePhone(tx, proof);
    else await consumeCode(tx, proof);
    return tx.user.create({
      data: {
        emailVerified: email ? new Date() : null,
        phoneVerified: phone ? new Date() : null,
        name,
        email,
        phone,
        passwordHash,
        role: inputRole,
        clinicId,
        accountStatus:
          role === "PHYSIOTHERAPIST" ? "PENDING_VERIFICATION" : "ACTIVE",
        patient:
          role === "PATIENT"
            ? {
                create: {
                  clinicId,
                  firstName: name.split(" ")[0],
                  lastName: name.split(" ").slice(1).join(" ") || name,
                  email,
                  phone,
                  referredById,
                },
              }
            : undefined,
        physiotherapist:
          role === "PHYSIOTHERAPIST"
            ? {
                create: {
                  clinicId: clinicId || null,
                  displayName: name,
                  id: profileId,
                  documents: {
                    create: encryptDocuments(
                      input.professional!.documents,
                      profileId,
                      input.professional!.rollNumber,
                    ),
                  },
                  graduationYear: input.professional?.graduationYear,
                  academicRecord:
                    input.professional?.rollNumber &&
                    !input.professional.documents.qualification
                      ? {
                          create: {
                            encryptedRollNumber: sealAcademicRoll(
                              input.professional.rollNumber,
                              profileId,
                            ),
                          },
                        }
                      : undefined,
                  qualification: input.professional?.qualification,
                  institution: input.professional?.institution,
                  licenseNumber: input.professional?.licenseNumber,
                  verificationStatus: "PENDING",
                },
              }
            : undefined,
      },
      include: {
        patient: { select: { id: true } },
        physiotherapist: { select: { id: true, verificationStatus: true } },
      },
    });
  });
  const tokens =
    user.accountStatus === "ACTIVE"
      ? await generateTokens(user, userAgent, ipAddress)
      : null;

  return {
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone,
      name: user.name,
      role: user.role,
      clinicId: user.clinicId,
      accountStatus: user.accountStatus,
      patient: user.patient,
      physiotherapist: user.physiotherapist,
    },
    tokens,
  };
}

function portalMatches(role: string, staff: boolean) {
  return staff
    ? ["PLATFORM_ADMIN", "RECEPTIONIST"].includes(role)
    : ["PATIENT", "PHYSIOTHERAPIST"].includes(role);
}

export async function login(
  input: LoginInput,
  userAgent?: string,
  ipAddress?: string,
  staff = false,
): Promise<{ user: UserWithProfile; tokens: AuthTokens }> {
  const user = await findAccount(input);
  const isValid = await verifyPassword(input.password, user?.passwordHash);
  if (
    !user ||
    !isValid ||
    !portalMatches(user.role, staff) ||
    (staff && input.phone)
  ) {
    throw ApiError.unauthorized(
      "INVALID_CREDENTIALS",
      "Check your sign-in details and password.",
    );
  }

  return finishLogin(user, input.expectedRole, userAgent, ipAddress);
}

const unavailableOtpLogin = () =>
  ApiError.unauthorized(
    "OTP_LOGIN_UNAVAILABLE",
    "Use a verified email or mobile number on your account, or sign in with your password.",
  );

type LoginProof =
  | Awaited<ReturnType<typeof checkPhone>>
  | Awaited<ReturnType<typeof checkCode>>;

export async function otpLogin(
  input: PhoneLoginInput | EmailLoginInput,
  userAgent?: string,
  ipAddress?: string,
) {
  // Validate possession before looking up the account. A callback number or
  // an unverified legacy email must never become a credential automatically.
  const proof =
    "phone" in input
      ? await checkPhone(input.phone, input.firebaseIdToken)
      : await checkCode(input.email, input.emailCode, "login");
  const user = await findAccount(
    "phone" in input ? { phone: input.phone } : { email: input.email },
  );
  if (
    !user ||
    !portalMatches(user.role, false) ||
    ("email" in input && !user.emailVerified)
  )
    throw unavailableOtpLogin();
  return finishLogin(user, input.expectedRole, userAgent, ipAddress, proof);
}

async function finishLogin(
  user: NonNullable<Awaited<ReturnType<typeof findAccount>>>,
  expectedRole: LoginInput["expectedRole"],
  userAgent?: string,
  ipAddress?: string,
  proof?: LoginProof,
): Promise<{ user: UserWithProfile; tokens: AuthTokens }> {
  // A role choice only narrows access. Never use it to assign a role.
  if (expectedRole && user.role !== expectedRole) {
    throw ApiError.forbidden(
      "ROLE_MISMATCH",
      "This account uses a different role. Select the correct role and sign in again.",
    );
  }

  if (user.accountStatus === "SUSPENDED") {
    throw ApiError.forbidden("ACCOUNT_SUSPENDED", "Account has been suspended");
  }

  if (
    user.accountStatus === "INACTIVE" ||
    (user.role === "PATIENT" && user.accountStatus !== "ACTIVE") ||
    (["PLATFORM_ADMIN", "RECEPTIONIST"].includes(user.role) &&
      user.accountStatus !== "ACTIVE")
  ) {
    throw ApiError.forbidden("ACCOUNT_INACTIVE", "Account is inactive");
  }

  if (
    user.role === "PHYSIOTHERAPIST" &&
    (user.accountStatus !== "ACTIVE" ||
      user.physiotherapist?.verificationStatus !== "VERIFIED" ||
      !user.physiotherapist.isActive)
  ) {
    const academic =
      user.physiotherapist?.verificationStatus === "PENDING" &&
      user.accountStatus === "PENDING_VERIFICATION" &&
      user.physiotherapist.isActive
        ? await prisma.academicRecord.findUnique({
            where: { physiotherapistId: user.physiotherapist.id },
            select: { reviewedAt: true },
          })
        : null;
    throw ApiError.forbidden(
      "NOT_VERIFIED",
      user.physiotherapist?.verificationStatus === "REJECTED"
        ? "This application was not approved. Contact your clinic or Vedapi."
        : academic?.reviewedAt
          ? "Your academic record is approved. Professional registration is still required for sign-in and bookings."
          : "Your physiotherapist account is awaiting approval.",
    );
  }

  const tokens = await prisma.$transaction(async (tx) => {
    if (proof) {
      // Claim the proof and issue the session atomically. Recheck eligibility
      // so a concurrent suspension, password reset or phone change cannot win a race.
      if ("proofKey" in proof) await consumePhone(tx, proof);
      else await consumeCode(tx, proof);
      const current = await tx.user.updateMany({
        where: {
          id: user.id,
          authVersion: user.authVersion,
          clinicId: user.clinicId,
          role: user.role,
          accountStatus: "ACTIVE",
          ...("proofKey" in proof
            ? { phone: user.phone, phoneVerified: { not: null } }
            : { email: user.email, emailVerified: { not: null } }),
          ...(user.role === "PATIENT"
            ? { patient: { isActive: true } }
            : {
                physiotherapist: {
                  isActive: true,
                  verificationStatus: "VERIFIED",
                },
              }),
        },
        data: { lastLoginAt: new Date() },
      });
      if (!current.count) throw unavailableOtpLogin();
    } else {
      await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });
    }
    return generateTokens(user, userAgent, ipAddress, tx);
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone,
      name: user.name,
      role: user.role,
      clinicId: user.clinicId,
      accountStatus: user.accountStatus,
      patient: user.patient,
      physiotherapist: user.physiotherapist,
    },
    tokens,
  };
}

async function generateTokens(
  user: Pick<User, "id" | "role" | "clinicId" | "authVersion">,
  userAgent?: string,
  ipAddress?: string,
  db: Prisma.TransactionClient = prisma,
): Promise<AuthTokens> {
  const accessTokenPayload: AccessTokenPayload = {
    sub: user.id,
    authVersion: user.authVersion,
    email: null,
    role: user.role,
    clinicId: user.clinicId,
  };

  const accessToken = generateAccessToken(accessTokenPayload);

  const refreshTokenPayload = {
    sub: user.id,
    authVersion: user.authVersion,
    tokenId: randomUUID(),
  };

  const refreshToken = generateRefreshToken(refreshTokenPayload);

  await createRefreshTokenRecord(
    refreshTokenPayload.tokenId,
    user.id,
    refreshToken,
    userAgent,
    ipAddress,
    db,
  );

  return { accessToken, refreshToken };
}

export async function refresh(
  refreshToken: string,
  userAgent?: string,
  ipAddress?: string,
  staff = false,
): Promise<AuthTokens> {
  const validation = await validateRefreshToken(refreshToken);
  if (!validation) {
    throw ApiError.unauthorized(
      "INVALID_REFRESH_TOKEN",
      "Refresh token expired or invalid",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: validation.userId },
    include: {
      patient: { select: { id: true } },
      physiotherapist: {
        select: {
          id: true,
          verificationStatus: true,
          isActive: true,
          licenseNumber: true,
        },
      },
    },
  });

  if (user && !portalMatches(user.role, staff)) {
    throw ApiError.unauthorized(
      "INVALID_REFRESH_TOKEN",
      "Invalid session for this portal.",
    );
  }
  if (!user) {
    throw ApiError.unauthorized("USER_NOT_FOUND", "User no longer exists");
  }

  if (
    user.accountStatus === "SUSPENDED" ||
    user.accountStatus === "INACTIVE" ||
    (user.role === "PATIENT" && user.accountStatus !== "ACTIVE") ||
    (["PLATFORM_ADMIN", "RECEPTIONIST"].includes(user.role) &&
      user.accountStatus !== "ACTIVE")
  ) {
    throw ApiError.forbidden("ACCOUNT_DISABLED", "Account is disabled");
  }

  if (
    user.role === "PHYSIOTHERAPIST" &&
    (user.accountStatus !== "ACTIVE" ||
      user.physiotherapist?.verificationStatus !== "VERIFIED" ||
      !user.physiotherapist.isActive)
  ) {
    throw ApiError.forbidden(
      "NOT_VERIFIED",
      "Physiotherapist account pending verification",
    );
  }

  // A failed replacement must not invalidate a usable session.
  return prisma.$transaction(async (tx) => {
    if (!(await revokeRefreshToken(validation.tokenId, tx))) {
      throw ApiError.unauthorized(
        "INVALID_REFRESH_TOKEN",
        "Refresh token expired or invalid",
      );
    }

    return generateTokens(user, userAgent, ipAddress, tx);
  });
}

export async function logout(refreshToken?: string): Promise<void> {
  if (refreshToken) {
    const validation = await validateRefreshToken(refreshToken);
    if (validation) {
      await revokeRefreshToken(validation.tokenId);
    }
  }
}

export async function logoutAll(userId: string): Promise<void> {
  await revokeAllUserRefreshTokens(userId);
}

export async function getCurrentUser(
  userId: string,
): Promise<UserWithProfile | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      patient: { select: { id: true } },
      physiotherapist: {
        select: { id: true, verificationStatus: true, licenseNumber: true },
      },
    },
  });

  if (!user) return null;

  return {
    id: user.id,
    email: user.email,
    phone: user.phone,
    name: user.name,
    role: user.role,
    clinicId: user.clinicId,
    accountStatus: user.accountStatus,
    patient: user.patient,
    physiotherapist: user.physiotherapist,
  };
}
