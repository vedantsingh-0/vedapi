import type { Clinic } from "@/visits/api";
/**
 * Types mirroring the REAL backend response contracts (verified in code):
 *
 *  GET /api/bookings/assigned  -> PaginatedBookings
 *    { bookings: BookingOutput[], total, page, limit, totalPages }
 *  GET /api/home-visits/assigned ->
 *    { homeVisits: AssignedHomeVisit[], total, page, limit, totalPages }
 *  PATCH /api/home-visits/:id/<action> -> { homeVisit: { ... } }
 *    (:id is the bookingId - see acceptHomeVisit(bookingId, ...))
 *
 * Dates arrive as ISO-8601 UTC strings (Prisma Date serialized by Express).
 */

export interface SchedulePatient {
  id: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
}

export interface ScheduleService {
  id: string;
  name: string;
  visitType: "HOME_VISIT" | "CLINIC_VISIT";
}

export interface ScheduleAddress {
  homeVisitSupported?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  locality?: string | null;
  isDefault?: boolean;
  id: string;
  label: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  postalCode: string;
}

/** One item from GET /api/bookings/assigned (BookingOutput subset used by the UI). */
export interface AssignedBooking {
  clinic?: Clinic | null;
  id: string;
  visitType: "HOME_VISIT" | "CLINIC_VISIT";
  scheduledStart: string;
  scheduledEnd: string;
  durationMinutes: number;
  status: string;
  patient?: SchedulePatient;
  service?: ScheduleService;
  patientAddress?: ScheduleAddress | null;
}

export interface AssignedBookingsResponse {
  bookings: AssignedBooking[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** One item from GET /api/home-visits/assigned. */
export interface AssignedHomeVisit {
  id: string;
  bookingId: string;
  status: string;
  assignedAt: string | null;
  acceptedAt: string | null;
  onTheWayAt: string | null;
  arrivedAt: string | null;
  sessionStartAt: string | null;
  sessionEndAt: string | null;
  completedAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
  booking: {
    id: string;
    scheduledStart: string;
    scheduledEnd: string;
    durationMinutes: number;
    status: string;
    visitType: string;
    service: { id: string; name: string };
    patient: SchedulePatient;
    patientAddress: ScheduleAddress | null;
  };
}

export interface AssignedHomeVisitsResponse {
  homeVisits: AssignedHomeVisit[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** Response of every PATCH /api/home-visits/:id/<action> endpoint. */
export interface HomeVisitActionResult {
  homeVisit: {
    homeVisitId: string;
    bookingId: string;
    status: string;
    acceptedAt?: string;
    onTheWayAt?: string;
    arrivedAt?: string;
    sessionStartAt?: string;
    sessionEndAt?: string;
    completedAt?: string;
  };
}
