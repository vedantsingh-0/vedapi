import type { BookingStatus } from "@prisma/client";

// A pending request holds the same time as an accepted visit.
export const occupiedStatuses: BookingStatus[] = ["REQUESTED", "ACCEPTED", "CONFIRMED", "RESCHEDULED"];
