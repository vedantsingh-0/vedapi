import { useEffect, useState } from "react";
import { api } from "@/api/client";
import { errorMessage } from "@/visits/api";

export type Provider = { id: string; displayName: string };
export type Service = {
  name: string;
  visitType: "HOME_VISIT" | "CLINIC_VISIT";
};
export type Page<T> = {
  items: T[];
  page: number;
  pages: number;
  total: number;
};
export type Reserved = {
  scheduledStart: string;
  scheduledEnd: string;
  status: string;
  visitType: Service["visitType"];
};
export type Booking = Reserved & {
  id: string;
  durationMinutes: number;
  createdAt: string;
  physiotherapist: Provider;
  service: Service;
  homeVisit: { status: string } | null;
  statusHistory: { toStatus: string; createdAt: string }[];
};
export type Call = {
  id: string;
  preferredAt: string;
  status: string;
  physiotherapist: Provider;
  service: Service;
};
export type Treatment = Service & {
  id: string;
  _count: { physiotherapists: number };
};
export type Day = {
  provider: Provider;
  date: string;
  hours: { startTime: string; endTime: string }[];
  blocks: { startTime: string | null; endTime: string | null }[];
  reserved: Reserved[];
  calls?: { scheduledStart: string; scheduledEnd: string }[];
  home: string[];
  clinic: string[];
  ready: { home: boolean; clinic: boolean };
  services: Service[];
  areas: { name: string; city: string; postalCode: string | null }[];
};

export const visitName = (type: Service["visitType"]) =>
  type === "HOME_VISIT" ? "Home visit" : "Clinic visit";
export function clock(value: string) {
  const [hours, minutes] = value.split(":");
  const hour = Number(hours);
  return (hour % 12 || 12) + ":" + minutes + (hour >= 12 ? " PM" : " AM");
}
const format = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kolkata",
});
export const time = (value: string) => format.format(new Date(value));
export const dateLabel = (value: string) =>
  new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));

export function useAdminData<T>(path: string, revision: number) {
  const key = path + ":" + revision;
  const [state, setState] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    void api
      .get<T>("/api/admin/" + path)
      .then((data) => {
        if (!cancelled) setState({ key, data });
      })
      .catch((err) => {
        if (!cancelled) setState({ key, error: errorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, key]);
  return state?.key === key ? state : undefined;
}
