import { api, ApiError } from "@/api/client";
import type { ScheduleAddress } from "@/schedule/types";

export interface Service {
  id: string;
  name: string;
}
export type Clinic = {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
};
export function clinicText(c?: Clinic | null) {
  return c
    ? [c.name, c.address, c.city, c.state, c.postalCode]
        .filter(Boolean)
        .join(", ")
    : "Clinic visit";
}
export interface Provider {
  clinic?: Clinic | null;
  specialization?: string;
  qualification?: string;
  yearsOfExperience?: number;
  bio?: string;
  availableTimes?: string[];
  id: string;
  displayName: string;
}
export type ProviderResults = {
  providers: Provider[];
  alternatives?: Provider[];
};
export interface Visit {
  holiday?: boolean;
  type?: "Home" | "Clinic";
  bookingId: string;
  status: string;
  booking: {
    scheduledStart: string;
    durationMinutes: number;
    service: Service;
    physiotherapist: Provider;
    patientAddress: ScheduleAddress | null;
    clinic?: Clinic | null;
  };
}
export interface Selection {
  clinic?: boolean;
  serviceId: string;
  patientAddressId: string;
  date: string;
  startTime: string;
}
export const durationMinutes = 45;
export const minutesFor = (f: Selection) => (f.clinic ? 30 : durationMinutes);
export function indiaDate(now = Date.now()) {
  return new Date(now + 330 * 60000).toISOString().slice(0, 10);
}
export function startInstant(date: string, time: string) {
  return new Date(date + "T" + time + ":00+05:30").toISOString();
}
export function formatVisit(instant: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(instant));
}
export function errorMessage(e: unknown) {
  return e instanceof ApiError
    ? e.message
    : "Could not reach Vedapi. Check your connection and try again.";
}
export function visitStatus(status: string) {
  const statuses: Record<string, string> = {
    REQUESTED: "Requested",
    CONFIRMED: "Confirmed",
    DECLINED: "Declined",
    EXPIRED: "Expired",
    RESCHEDULED: "Rescheduled",
    ASSIGNED: "Awaiting confirmation",
    ACCEPTED: "Confirmed",
    ON_THE_WAY: "On the way",
    ARRIVED: "Arrived",
    IN_SESSION: "In session",
    COMPLETED: "Completed",
    CANCELLED: "Cancelled",
    NO_SHOW: "No-show",
  };
  return statuses[status] ?? status;
}
export function services(clinic = false) {
  return api.get<{ services: Service[] }>(
    "/api/services?visitType=" +
      (clinic ? "CLINIC_VISIT" : "HOME_VISIT") +
      "&isActive=true&limit=100",
  );
}
export function addresses(patientId: string) {
  return api.get<{ patient: { addresses: ScheduleAddress[] } }>(
    "/api/patients/" + patientId,
  );
}
export function saveAddress(
  patientId: string,
  data: {
    label?: string;
    addressLine2?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    addressLine1: string;
    locality: string;
    postalCode: string;
    city: string;
    state: string;
  },
) {
  return api.post<{ address: ScheduleAddress }>(
    "/api/patients/" + patientId + "/addresses",
    { label: "Home", ...data },
  );
}
export function findProviders(f: Selection, page = 1) {
  const params = new URLSearchParams({
    serviceId: f.serviceId,
    ...(f.clinic ? {} : { patientAddressId: f.patientAddressId }),
    scheduledStart: startInstant(f.date, f.startTime),
    durationMinutes: String(minutesFor(f)),
    page: String(page),
    includeTimes: "true",
  });
  return api.get<ProviderResults & { totalPages: number }>(
    (f.clinic
      ? "/api/clinic-providers?"
      : "/api/home-visits/eligible-providers?") + params,
  );
}
export function requestVisit(
  f: Selection,
  physiotherapistId: string,
  key: string,
) {
  return api.book<{ booking: { id: string } }>(
    {
      serviceId: f.serviceId,
      startTime: f.startTime,
      ...(f.clinic ? {} : { patientAddressId: f.patientAddressId }),
      date: f.date + "T00:00:00.000Z",
      durationMinutes: minutesFor(f),
      physiotherapistId,
      visitType: f.clinic ? "CLINIC_VISIT" : "HOME_VISIT",
    },
    key,
  );
}
export const getVisits = (page: number) =>
  api.get<{ homeVisits: Visit[]; totalPages: number }>(
    "/api/home-visits/me?limit=100&page=" + page,
  );
export const cancelVisit = (bookingId: string, clinic = false) =>
  api.patch(
    (clinic ? "/api/bookings/" : "/api/home-visits/") + bookingId + "/cancel",
    {},
  );
