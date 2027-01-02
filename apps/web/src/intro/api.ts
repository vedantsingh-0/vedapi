import { api } from "@/api/client";
import type { ProviderResults, Service } from "@/visits/api";

export const clinicPrice = "From ₹400 per clinic visit";
export const visitPrice = "From ₹600 per home visit";
export const priceNote =
  "Your physiotherapist will agree on the final price with you after the free demo.";
export type CallStatus = "REQUESTED" | "CONFIRMED" | "COMPLETED" | "CANCELLED";
export type CallInput = {
  serviceId: string;
  physiotherapistId: string;
  phone: string;
  preferredAt: string;
};
export type IntroCall = {
  id: string;
  preferredAt: string;
  status: CallStatus;
  phone: string;
  patient: { firstName: string; lastName: string };
  physiotherapist: { displayName: string };
  service: { name: string };
};
export type CallData = { calls: IntroCall[]; referralCode?: string };
const path = "/api/intro-calls";
export const callsAPI = {
  list: () => api.get<CallData>(path + "/me"),
  providers: (serviceId: string, preferredAt: string) =>
    api.get<ProviderResults>(
      path + "/providers?" + new URLSearchParams({ serviceId, preferredAt }),
    ),
  request: (input: CallInput) => api.post<{ call: IntroCall }>(path, input),
  change: (id: string, status: Exclude<CallStatus, "REQUESTED">) =>
    api.patch<{ status: CallStatus }>(path + "/" + encodeURIComponent(id), {
      status,
    }),
};
export type CallGateway = typeof callsAPI;
export const halfHours = Array.from(
  { length: 18 },
  (_, i) =>
    String(Math.floor(i / 2) + 9).padStart(2, "0") + (i % 2 ? ":30" : ":00"),
);
export function callTime(t: string) {
  const [hour, min] = t.split(":");
  return (
    (Number(hour) % 12 || 12) + ":" + min + (Number(hour) < 12 ? " AM" : " PM")
  );
}
export type Catalog = () => Promise<{ services: Service[] }>;
