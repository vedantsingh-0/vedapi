import { Request, Response, NextFunction } from "express";
import { ApiError } from "../../../common/errors/api-error.js";

export type Role = "CLINIC_ADMIN" | "PHYSIOTHERAPIST" | "RECEPTIONIST" | "PATIENT" | "PLATFORM_ADMIN";

export function authorize(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(ApiError.unauthorized("UNAUTHORIZED", "Authentication required"));
      return;
    }

    const userRole = req.user.role as Role;

    if (!allowedRoles.includes(userRole)) {
      next(ApiError.forbidden("FORBIDDEN", "Role not authorized for this action"));
      return;
    }

    next();
  };
}

export function requireClinicAccess(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(ApiError.unauthorized("UNAUTHORIZED", "Authentication required"));
    return;
  }

  const { role, clinicId } = req.user;

  // PLATFORM_ADMIN has platform-level access, no clinic required
  if (role === "PLATFORM_ADMIN") {
    next();
    return;
  }

  if (role === "CLINIC_ADMIN" || role === "RECEPTIONIST") {
    if (!clinicId) {
      next(ApiError.forbidden("FORBIDDEN", "User not associated with a clinic"));
      return;
    }
  }

  if (role === "PHYSIOTHERAPIST" && !clinicId) {
    // Independent physiotherapist - allowed, but no clinic context available
    // Future clinic-scoped endpoints should explicitly check clinicId presence
  }

  next();
}

export function getCurrentUserClinicId(req: Request): string | null {
  return req.user?.clinicId ?? null;
}

export function getCurrentUserId(req: Request): string | null {
  return req.user?.sub ?? null;
}

export function getCurrentUserRole(req: Request): Role | null {
  return (req.user?.role as Role) ?? null;
}