import { previewRebook, requestRebook } from "./rebook";
import * as visits from "@/visits/api";
import { api } from "@/api/client";
import { live, pages } from "@/workspace/gateway";
import type { ScheduleAddress } from "@/schedule/types";
import type { Visit } from "@/visits/api";

export type AddressInput = Parameters<typeof visits.saveAddress>[1];
export interface PatientGateway {
  services: typeof visits.services;
  addresses: typeof visits.addresses;
  saveAddress: typeof visits.saveAddress;
  findProviders: typeof visits.findProviders;
  availableTimes?: (selection: visits.Selection) => string[];
  requestVisit: typeof visits.requestVisit;
  previewRebook: typeof previewRebook;
  requestRebook: typeof requestRebook;
  cancelVisit: typeof visits.cancelVisit;
  notes: typeof live.notes;
  appointments: () => Promise<Visit[]>;
  makeDefault: (patientId: string, addressId: string) => Promise<void>;
  updateAddress: (
    patientId: string,
    addressId: string,
    data: AddressInput,
  ) => Promise<ScheduleAddress>;
  deleteAddress: (patientId: string, addressId: string) => Promise<void>;
}

type Booking = Visit["booking"] & {
  id: string;
  status: string;
  visitType: string;
};
export function combine(home: Visit[], all: Booking[]): Visit[] {
  const byId = new Map(home.map((v) => [v.bookingId, v]));
  for (const b of all) {
    if (!byId.has(b.id))
      byId.set(b.id, {
        bookingId: b.id,
        status: b.status,
        booking: b,
        type: b.visitType === "CLINIC_VISIT" ? "Clinic" : "Home",
      });
  }
  return [...byId.values()].sort(
    (a, b) =>
      Date.parse(a.booking.scheduledStart) -
      Date.parse(b.booking.scheduledStart),
  );
}
const addressPath = (pid: string, id: string) =>
  "/api/patients/" + pid + "/addresses/" + id;
export const patientAPI: PatientGateway = {
  ...visits,
  previewRebook,
  requestRebook,
  notes: live.notes,
  async appointments() {
    const [home, all, holidays] = await Promise.all([
      pages(async (page) => {
        const { homeVisits, totalPages } = await visits.getVisits(page);
        return { rows: homeVisits, totalPages };
      }),
      pages(async (page) => {
        const { bookings, totalPages } = await api.get<{
          bookings: Booking[];
          totalPages: number;
        }>("/api/bookings/me?limit=100&page=" + page);
        return { rows: bookings, totalPages };
      }),
      api.get<{ bookingIds: string[] }>("/api/bookings/holidays"),
    ]);
    const ids = new Set(holidays.bookingIds);
    return combine(home, all).map(v => ids.has(v.bookingId) ? { ...v, holiday:true } : v);
  },
  async makeDefault(pid, id) {
    await api.post(addressPath(pid, id) + "/default", {});
  },
  async updateAddress(pid, id, data) {
    const { address } = await api.patch<{ address: ScheduleAddress }>(
      addressPath(pid, id),
      data,
    );
    return address;
  },
  async deleteAddress(pid, id) {
    await api.del(addressPath(pid, id));
  },
};
export function addressText(a: ScheduleAddress) {
  return [
    a.addressLine1,
    a.addressLine2,
    a.locality,
    a.city,
    a.state,
    a.postalCode,
  ]
    .filter(Boolean)
    .join(", ");
}
