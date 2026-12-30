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
    next(ApiError.unauthorized("UNAUTHORIZED", "Missing or invalid authorization header"));
    return;
  }

  const token = authHeader.substring(7);
  const payload = verifyAccessToken(token);

  if (!payload) {
    next(ApiError.unauthorized("TOKEN_EXPIRED", "Access token expired or invalid"));
    return;
  }

  // A revoked administrator cannot continue using a previously issued token.
  if (payload.role === "PLATFORM_ADMIN" || payload.role === "CLINIC_ADMIN") {
    try {
      const admin = await prisma.user.findFirst({
        where: { id: payload.sub, role: payload.role, accountStatus: "ACTIVE", clinicId: payload.clinicId },
        select: { id: true },
      });
      if (!admin) {
        next(ApiError.forbidden("ADMIN_ACCESS_REVOKED", "Administrator access is no longer active."));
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
          id: payload.sub, role: "PHYSIOTHERAPIST", clinicId: payload.clinicId,
          accountStatus: "ACTIVE",
          physiotherapist: { isActive: true, verificationStatus: "VERIFIED" },
        },
        select: { id: true },
      });
      if (!approved) {
        next(ApiError.forbidden("NOT_VERIFIED", "This clinician account is not approved for access."));
        return;
      }
    } catch (error) {
      next(error);
      return;
    }
  }
  req.user = payload;
  next();
}

export function optionalAuthenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next();
    return;
  }

  const token = authHeader.substring(7);
  const payload = verifyAccessToken(token);

  if (payload) {
    req.user = payload;
  }

  next();
}
