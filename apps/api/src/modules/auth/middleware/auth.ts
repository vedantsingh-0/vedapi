import type { Request, Response, NextFunction } from "express";
import type { AccessTokenPayload } from "../utils/tokens.js";
import { verifyAccessToken } from "../utils/tokens.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { prisma } from "../../../db.js";

declare module "express-serve-static-core" {
  interface Request {
    user?: AccessTokenPayload;
    id?: string; // per-request correlation id (set by correlationId middleware)
  }
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next(
      ApiError.unauthorized(
        "UNAUTHORIZED",
        "Missing or invalid authorization header",
      ),
    );
    return;
  }

  const token = authHeader.substring(7);
  const payload = verifyAccessToken(token);

  if (
    !payload ||
    (!payload.tokenId &&
      (process.env.NODE_ENV === "production" ||
        process.env.VEDAPI_STAGING === "true")) ||
    ![
      "PATIENT",
      "PHYSIOTHERAPIST",
      "RECEPTIONIST",
      "CLINIC_ADMIN",
      "PLATFORM_ADMIN",
    ].includes(payload.role)
  ) {
    next(
      ApiError.unauthorized("TOKEN_EXPIRED", "Access token expired or invalid"),
    );
    return;
  }

  const session = {
    authVersion: payload.authVersion ?? 0,
    ...(payload.tokenId && {
      refreshTokens: {
        some: {
          id: payload.tokenId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
      },
    }),
  };
  if (payload.role === "RECEPTIONIST") {
    try {
      const staff =
        payload.clinicId &&
        (await prisma.user.findFirst({
          where: {
            id: payload.sub,
            ...session,
            role: "RECEPTIONIST",
            accountStatus: "ACTIVE",
            clinicId: payload.clinicId,
            clinic: { isActive: true },
          },
          select: { callDeskOnly: true },
        }));
      if (!staff)
        return next(
          ApiError.forbidden(
            "STAFF_ACCESS_REVOKED",
            "Reception access is no longer active.",
          ),
        );
      if (
        staff.callDeskOnly &&
        !["/api/auth", "/api/reception"].includes(req.baseUrl)
      )
        return next(
          ApiError.forbidden(
            "CALLS_ONLY",
            "This account can only manage intro calls.",
          ),
        );
    } catch (error) {
      return next(error);
    }
  }
  // A revoked administrator cannot continue using a previously issued token.
  if (payload.role === "PLATFORM_ADMIN" || payload.role === "CLINIC_ADMIN") {
    try {
      const admin = await prisma.user.findFirst({
        where: {
          id: payload.sub,
          ...session,
          role: payload.role,
          accountStatus: "ACTIVE",
          clinicId: payload.clinicId,
        },
        select: { id: true },
      });
      if (!admin) {
        next(
          ApiError.forbidden(
            "ADMIN_ACCESS_REVOKED",
            "Administrator access is no longer active.",
          ),
        );
        return;
      }
    } catch (error) {
      next(error);
      return;
    }
  }
  // Existing tokens must not outlive a clinician's approval or clinic assignment.
  if (payload.role === "PHYSIOTHERAPIST") {
    try {
      const approved = await prisma.user.findFirst({
        where: {
          id: payload.sub,
          ...session,
          role: "PHYSIOTHERAPIST",
          clinicId: payload.clinicId,
          accountStatus: "ACTIVE",
          physiotherapist: { isActive: true, verificationStatus: "VERIFIED" },
        },
        select: { id: true },
      });
      if (!approved) {
        next(
          ApiError.forbidden(
            "NOT_VERIFIED",
            "This clinician account is not approved for access.",
          ),
        );
        return;
      }
    } catch (error) {
      next(error);
      return;
    }
  }
  if (payload.role === "PATIENT") {
    try {
      const active = await prisma.user.findFirst({
        where: {
          id: payload.sub,
          ...session,
          role: "PATIENT",
          accountStatus: "ACTIVE",
          clinicId: payload.clinicId,
        },
        select: { id: true },
      });
      if (!active)
        return next(
          ApiError.forbidden("ACCOUNT_DISABLED", "Account is disabled"),
        );
    } catch (error) {
      return next(error);
    }
  }
  req.user = payload;
  next();
}
