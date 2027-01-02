import {
  encryptDocuments,
  sealAcademicRoll,
} from "../../physiotherapist/documents.js";
import type { User, Prisma } from "@prisma/client";
import { checkCode, consumeCode, sendCode } from "./verification.js";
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
  EmailLoginInput,
  StaffLoginInput,
} from "../schemas/auth.js";

export interface AuthTokens {
  sessionId: string;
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

async function findAccount(email: string) {
  return prisma.user.findUnique({
    where: { email },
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
  const { name, email, password, role: inputRole, clinicId } = input;
  const role = inputRole as string;

  const proof = await checkCode(email, input.emailCode);
  const existingUser = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  if (existingUser) {
    throw ApiError.conflict("EMAIL_EXISTS", "Email already registered");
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
    await consumeCode(tx, proof);
    return tx.user.create({
      data: {
        emailVerified: new Date(),
        name,
        email,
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

async function staffAccount(
  input: Pick<StaffLoginInput, "email" | "password">,
) {
  const user = await findAccount(input.email);
  const valid = await verifyPassword(input.password, user?.passwordHash);
  if (
    !user ||
    !valid ||
    user.accountStatus !== "ACTIVE" ||
    !portalMatches(user.role, true)
  )
    throw ApiError.unauthorized(
      "INVALID_CREDENTIALS",
      "Check your sign-in details and password.",
    );
  return user;
}

export async function requestStaffCode(
  input: Pick<StaffLoginInput, "email" | "password">,
) {
  await staffAccount(input);
  await sendCode(input.email, "staff");
}

export async function staffLogin(
  input: StaffLoginInput,
  userAgent?: string,
  ipAddress?: string,
) {
  const user = await staffAccount(input);
  const proof = await checkCode(input.email, input.emailCode, "staff");
  return finishLogin(user, undefined, userAgent, ipAddress, proof);
}

const unavailableOtpLogin = () =>
  ApiError.unauthorized(
    "OTP_LOGIN_UNAVAILABLE",
    "Use the email on your account. For an older account, choose Password + OTP.",
  );

type LoginProof = Awaited<ReturnType<typeof checkCode>>;

export async function otpLogin(
  input: EmailLoginInput | LoginInput,
  userAgent?: string,
  ipAddress?: string,
) {
  const proof = await checkCode(input.email, input.emailCode, "login");
  const user = await findAccount(input.email);
  // An older, unverified address cannot become a credential with email alone.
  const valid =
    "password" in input
      ? await verifyPassword(input.password, user?.passwordHash)
      : !!user?.emailVerified;
  if (!user || !portalMatches(user.role, false) || !valid)
    throw unavailableOtpLogin();
  return finishLogin(user, input.expectedRole, userAgent, ipAddress, proof);
}

async function finishLogin(
  user: NonNullable<Awaited<ReturnType<typeof findAccount>>>,
  expectedRole: LoginInput["expectedRole"] | undefined,
  userAgent: string | undefined,
  ipAddress: string | undefined,
  proof: LoginProof,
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
    // Claim the proof and issue the session atomically. Recheck eligibility
    // so a concurrent suspension, password reset or email change cannot win a race.
    await consumeCode(tx, proof);
    const current = await tx.user.updateMany({
      where: {
        id: user.id,
        authVersion: user.authVersion,
        clinicId: user.clinicId,
        role: user.role,
        accountStatus: "ACTIVE",
        email: user.email,
        emailVerified: user.emailVerified,
        ...(user.role === "PATIENT"
          ? { patient: { isActive: true } }
          : user.role === "PHYSIOTHERAPIST"
            ? {
                physiotherapist: {
                  isActive: true,
                  verificationStatus: "VERIFIED",
                },
              }
            : { passwordHash: user.passwordHash }),
      },
      data: {
        lastLoginAt: new Date(),
        emailVerified: user.emailVerified ?? new Date(),
      },
    });
    if (!current.count) throw unavailableOtpLogin();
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
  sessionId: string = randomUUID(),
): Promise<AuthTokens> {
  const tokenId = randomUUID();
  const accessTokenPayload: AccessTokenPayload = {
    tokenId,
    sub: user.id,
    authVersion: user.authVersion,
    email: null,
    role: user.role,
    clinicId: user.clinicId,
  };

  const accessToken = generateAccessToken(accessTokenPayload);

  const refreshTokenPayload = {
    sessionId,
    sub: user.id,
    authVersion: user.authVersion,
    tokenId,
    role: user.role,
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

  return { accessToken, refreshToken, sessionId };
}

export async function refresh(
  refreshToken: string,
  sessionId: string,
  userAgent?: string,
  ipAddress?: string,
  staff = false,
): Promise<AuthTokens> {
  const validation = await validateRefreshToken(refreshToken, sessionId);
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

  if (
    user &&
    (validation.role !== user.role ||
      validation.authVersion !== user.authVersion ||
      !portalMatches(user.role, staff))
  ) {
    throw ApiError.unauthorized(
      "INVALID_REFRESH_TOKEN",
      "Invalid session for this portal.",
    );
  }
  if (!user) {
    throw ApiError.unauthorized("USER_NOT_FOUND", "User no longer exists");
  }

  // Old sessions must not keep granting access to an unverified public account.
  if (!user.emailVerified)
    throw ApiError.unauthorized(
      "INVALID_REFRESH_TOKEN",
      "Verify your email and sign in again.",
    );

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

    return generateTokens(user, userAgent, ipAddress, tx, sessionId);
  });
}

export async function logout(
  refreshToken: string,
  sessionId: string,
): Promise<void> {
  if (refreshToken) {
    const validation = await validateRefreshToken(refreshToken, sessionId);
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
