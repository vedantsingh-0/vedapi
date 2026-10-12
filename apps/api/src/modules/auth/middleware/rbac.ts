import type { Request, Response, NextFunction } from "express";
import { ApiError } from "../../../common/errors/api-error.js";
import { AuditAction, AuditOutcome } from "@prisma/client";
import { recordDenialAudit } from "../../../modules/audit/services/audit.js";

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

export interface AuthorizeAuditMeta {
  resourceType: string;
  action?: AuditAction;
}

/**
 * Like authorize(...roles), but records a best-effort DENIED-access audit entry
 * before rejecting. Used on privileged patient routes so that rejected
 * PLATFORM_ADMIN (and other disallowed-role) attempts are observable WITHOUT
 * ever granting access.
 *
 * Guarantees:
 *  - The audit write is best-effort; if it fails the request is STILL denied
 *    (403). A denial-audit failure can never grant access.
 *  - Only non-PII metadata is recorded (actor id/role, action, resource type,
 *    and the target resource id from the URL param if present).
 */
export function authorizeWithAudit(
  allowedRoles: Role[],
  meta: AuthorizeAuditMeta,
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(ApiError.unauthorized("UNAUTHORIZED", "Authentication required"));
      return;
    }

    const userRole = req.user.role as Role;
    if (allowedRoles.includes(userRole)) {
      next();
      return;
    }

    const resourceId = (req.params?.id ?? req.params?.patientId ?? null) as string | null;
    // Fire-and-forget best-effort denial audit; do not await (never block/alter
    // the denial). Swallow errors inside the writer.
    void recordDenialAudit({
      actorUserId: req.user.sub,
      actorRole: userRole,
      action: meta.action ?? AuditAction.PATIENT_ACCESS_DENIED,
      outcome: AuditOutcome.FAILURE,
      resourceType: meta.resourceType,
      resourceId,
      clinicId: req.user.clinicId ?? null,
      requestId: req.id ?? null,
      reason: null,
    }).catch(() => {
      /* best-effort: never affects the 403 */
    });

    next(ApiError.forbidden("FORBIDDEN", "Role not authorized for this action"));
  };
}
