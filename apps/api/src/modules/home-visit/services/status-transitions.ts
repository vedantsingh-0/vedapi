import { ApiError } from "../../../common/errors/api-error.js";

export type HomeVisitStatus =
  | "REQUESTED"
  | "ASSIGNED"
  | "ACCEPTED"
  | "ON_THE_WAY"
  | "ARRIVED"
  | "IN_SESSION"
  | "COMPLETED"
  | "CANCELLED"
  | "NO_SHOW";

/**
 * Valid HomeVisit status transitions.
 * Key: current status, Value: allowed next statuses.
 * Based on the lifecycle:
 * REQUESTED → ASSIGNED → ACCEPTED → (optional ON_THE_WAY) → IN_SESSION → COMPLETED
 * with CANCELLED/NO_SHOW from appropriate states
 */
const VALID_TRANSITIONS: Record<HomeVisitStatus, HomeVisitStatus[]> = {
  REQUESTED: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["ON_THE_WAY", "IN_SESSION", "NO_SHOW", "CANCELLED"],
  ON_THE_WAY: ["ARRIVED", "IN_SESSION", "NO_SHOW", "CANCELLED"],
  ARRIVED: ["IN_SESSION", "NO_SHOW", "CANCELLED"],
  IN_SESSION: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

/**
 * Check if a status transition is valid.
 * Throws ApiError if invalid.
 */
export function validateHomeVisitTransition(
  currentStatus: HomeVisitStatus,
  nextStatus: HomeVisitStatus
): void {
  const allowed = VALID_TRANSITIONS[currentStatus];

  if (!allowed) {
    throw ApiError.badRequest(
      "INVALID_STATUS",
      `Unknown current status: ${currentStatus}`
    );
  }

  if (!allowed.includes(nextStatus)) {
    throw ApiError.badRequest(
      "INVALID_HOME_VISIT_TRANSITION",
      `Cannot transition from ${currentStatus} to ${nextStatus}. Allowed: ${allowed.join(", ")}`
    );
  }
}

/**
 * Check if a transition is valid without throwing.
 * Returns true if valid, false otherwise.
 */
export function isValidHomeVisitTransition(
  currentStatus: HomeVisitStatus,
  nextStatus: HomeVisitStatus
): boolean {
  const allowed = VALID_TRANSITIONS[currentStatus];
  return allowed ? allowed.includes(nextStatus) : false;
}

/**
 * Get allowed next statuses for a given current status.
 */
export function getAllowedHomeVisitTransitions(
  currentStatus: HomeVisitStatus
): HomeVisitStatus[] {
  return VALID_TRANSITIONS[currentStatus] || [];
}

/**
 * Check if a status is a terminal state (no further transitions allowed).
 */
export function isTerminalHomeVisitStatus(status: HomeVisitStatus): boolean {
  return VALID_TRANSITIONS[status]?.length === 0;
}
