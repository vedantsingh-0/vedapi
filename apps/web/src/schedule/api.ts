/**
 * Schedule API calls against the REAL backend endpoints (verified contracts):
 *
 *  GET  /api/bookings/assigned?page=1&limit=100  (PHYSIOTHERAPIST)
 *  GET  /api/home-visits/assigned?page=1&limit=100 (PHYSIOTHERAPIST)
 *  PATCH /api/home-visits/:bookingId/<action>     (PHYSIOTHERAPIST)
 *      action in allow-list: accept | on-the-way | start | complete | no-show
 *      :id is the BOOKING id (backend resolves HomeVisit by bookingId).
 *
 * Both list schemas allow limit up to 100. Patient data is whatever the
 * backend authorizes for the signed-in physiotherapist - the frontend never
 * widens it. No tokens or patient data are logged here.
 */
import { api } from "@/api/client";
import type {
  AssignedBookingsResponse,
  AssignedHomeVisitsResponse,
  HomeVisitActionResult,
} from "./types";
import type { HomeVisitAction } from "./logic";

const LIST_LIMIT = 100;

export function fetchAssignedBookings(): Promise<AssignedBookingsResponse> {
  return api.get<AssignedBookingsResponse>(
    `/api/bookings/assigned?page=1&limit=${LIST_LIMIT}`,
  );
}

export function fetchAssignedHomeVisits(): Promise<AssignedHomeVisitsResponse> {
  return api.get<AssignedHomeVisitsResponse>(
    `/api/home-visits/assigned?page=1&limit=${LIST_LIMIT}`,
  );
}

/**
 * Perform one home-visit lifecycle action. The slug is typed to the fixed
 * allow-list (never user input), and bookingId comes from the backend list
 * response - both are server-controlled identifiers.
 */
export function runHomeVisitAction(
  bookingId: string,
  action: HomeVisitAction,
): Promise<HomeVisitActionResult> {
  return api.patch<HomeVisitActionResult>(
    `/api/home-visits/${bookingId}/${action.slug}`,
    action.slug === "no-show" ? { confirmNoShow: true } : {},
  );
}
