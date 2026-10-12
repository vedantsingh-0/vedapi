import { AuditOutcome } from "@prisma/client";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type { PatientAuditEvent } from "../schemas/audit.js";

/**
 * Centralized, PII-minimizing patient-access audit writer.
 *
 * Two entry points:
 *  - recordPatientAudit(tx, event): participates in the caller's Prisma
 *    transaction so a privileged patient operation and its audit row commit (or
 *    roll back) atomically. Used for SUCCESSFUL privileged access (fail-closed).
 *  - recordDenialAudit(event): standalone best-effort write for DENIED access
 *    attempts. Failure to persist a denial-audit must NEVER grant access and
 *    must NEVER change the response; it is swallowed (logged) and the request
 *    proceeds to its normal 403.
 *
 * Privacy: only the allow-listed keys are ever persisted. No patient names,
 * contact details, addresses, DOB, medicalHistory, notes, request bodies,
 * passwords, or tokens are stored. `reason` is the only free-text field and is
 * a short administrative purpose supplied by the caller (never derived from a
 * request body).
 */

type Tx = Prisma.TransactionClient | PrismaClient;

// Defense-in-depth: mirrors adminPurposeSchema's 200-char cap. The centralized
// writer REJECTS an over-long administrative reason (throws) instead of
// silently truncating it, so a caller bug can never drop content or store
// oversized free text. The fail-closed path propagates the error inside the
// caller's transaction (rollback); the best-effort denial path logs and drops
// the row - never granting access either way.
const REASON_MAX_LENGTH = 200;

function toRow(event: PatientAuditEvent): Prisma.PatientAuditLogUncheckedCreateInput {
  if (event.reason != null && event.reason.length > REASON_MAX_LENGTH) {
    throw ApiError.badRequest(
      "AUDIT_REASON_TOO_LONG",
      "Administrative reason must be at most " + REASON_MAX_LENGTH + " characters",
    );
  }

  // Whitelist projection: guarantees no extra/PII keys can slip in even if a
  // caller passes a broader object.
  const row: Prisma.PatientAuditLogUncheckedCreateInput = {
    actorUserId: event.actorUserId,
    actorRole: event.actorRole,
    action: event.action,
    outcome: event.outcome ?? AuditOutcome.SUCCESS,
    resourceType: event.resourceType,
    resourceId: event.resourceId ?? null,
    clinicId: event.clinicId ?? null,
    requestId: event.requestId ?? null,
    reason: event.reason ?? null,
    resultCount: event.resultCount ?? null,
  };
  return row;
}

/**
 * Fail-closed writer for SUCCESSFUL privileged patient-data operations.
 * Must be called with the SAME transaction client used for the operation, so
 * patient data is never returned before this audit row commits. If the insert
 * throws, the whole transaction rolls back and the caller surfaces an error.
 */
export async function recordPatientAudit(
  tx: Tx,
  event: PatientAuditEvent,
): Promise<void> {
  await tx.patientAuditLog.create({ data: toRow(event) });
}

/**
 * Best-effort writer for DENIED access attempts (fail-open on the audit write
 * only). Never throws in a way that grants access or alters the response: any
 * persistence error is logged and swallowed. The caller still returns 403.
 */
export async function recordDenialAudit(event: PatientAuditEvent): Promise<void> {
  try {
    await prisma.patientAuditLog.create({ data: toRow({ ...event, outcome: AuditOutcome.FAILURE }) });
  } catch (err) {
    // Best-effort: a failure to record a denial must never grant access.
    console.error("audit: failed to persist denial audit", (err as Error).message);
  }
}

/**
 * Error surfaced when privileged patient-data access cannot be safely audited
 * (fail-closed). Never returns patient data.
 */
export function auditUnavailableError(): ApiError {
  return new ApiError(503, "AUDIT_UNAVAILABLE", "Unable to record required audit entry");
}
