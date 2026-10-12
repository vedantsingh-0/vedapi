import { z } from "zod";
import type { AuditAction, AuditOutcome } from "@prisma/client";

/**
 * Validation for the X-Admin-Purpose header required for privileged
 * (PLATFORM_ADMIN) patient-data access. Trimmed and length-limited to 10-200
 * characters. This is a short human-entered administrative justification; it is
 * NOT a place for clinical notes or patient data, and it is never populated
 * from request bodies.
 */
export const adminPurposeSchema = z
  .string()
  .trim()
  .min(10, "Administrative purpose must be at least 10 characters")
  .max(200, "Administrative purpose must be at most 200 characters");

/**
 * Shape of an audit event accepted by the centralized writer. Deliberately
 * contains NO patient PII: only identifiers, an enum action/outcome, an
 * optional short reason, and coarse list metadata (resultCount).
 */
export interface PatientAuditEvent {
  actorUserId: string;
  actorRole: "CLINIC_ADMIN" | "PHYSIOTHERAPIST" | "RECEPTIONIST" | "PATIENT" | "PLATFORM_ADMIN";
  action: AuditAction;
  outcome?: AuditOutcome;
  resourceType: string;
  resourceId?: string | null;
  clinicId?: string | null;
  requestId?: string | null;
  reason?: string | null;
  resultCount?: number | null;
}

// Runtime guard (defense-in-depth): the writer only ever persists these keys.
export const patientAuditEventKeys = [
  "actorUserId",
  "actorRole",
  "action",
  "outcome",
  "resourceType",
  "resourceId",
  "clinicId",
  "requestId",
  "reason",
  "resultCount",
] as const;
