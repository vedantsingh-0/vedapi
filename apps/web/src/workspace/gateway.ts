import { api, ApiError } from "@/api/client";
import { runHomeVisitAction } from "@/schedule/api";
import {
  fetchSessionNotes,
  createSessionNote,
  type CreateSessionNoteInput,
  type SessionNote,
} from "@/schedule/notes-api";
import type { AssignedBooking, AssignedHomeVisit } from "@/schedule/types";
import {
  appointments,
  markHolidayVisits,
  type Schedule,
  type Appointment,
  type Action,
} from "./model";

export interface Hours {
  id: string;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
}
export type NewHours = Pick<Hours, "dayOfWeek" | "startTime" | "endTime">;
export interface Gateway {
  schedule: () => Promise<Schedule>;
  transition: (visit: Appointment, action: Action) => Promise<void>;
  notes: (id: string) => Promise<SessionNote[]>;
  record: (id: string, body: CreateSessionNoteInput) => Promise<SessionNote>;
  hours: () => Promise<Hours[]>;
  addHours: (entry: NewHours) => Promise<void>;
  removeHours: (id: string) => Promise<void>;
}
export function message(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "Could not reach Vedapi. Check your connection and try again.";
}

// Keep each feed separate: one failed request must not erase the other lists.
export async function pages<T>(
  fetch: (page: number) => Promise<{ totalPages: number; rows: T[] }>,
) {
  const list: T[] = [];
  let page = 1;
  let hasMore: boolean;
  do {
    const data = await fetch(page);
    list.push(...data.rows);
    hasMore = page < data.totalPages && data.rows.length > 0;
    page++;
  } while (hasMore);
  return list;
}
function list<T>(url: string, field: string) {
  return pages<T>(async (page) => {
    const data = await api.get<{ totalPages: number } & Record<string, T[]>>(
      url + "?page=" + page + "&limit=100",
    );
    return { totalPages: data.totalPages, rows: data[field] };
  });
}
export const live: Gateway = {
  async schedule() {
    const [assigned, home, requested, holidays] = await Promise.allSettled([
      list<AssignedBooking>("/api/bookings/assigned", "bookings"),
      list<AssignedHomeVisit>("/api/home-visits/assigned", "homeVisits"),
      list<AssignedBooking>("/api/bookings/requests", "bookings"),
      api.get<{ holidays: { date: string }[] }>("/api/availability/holidays")
        .then(result => result.holidays.map(h => h.date)),
    ]);
    const errors: string[] = [];
    function values<T>(r: PromiseSettledResult<T[]>, name: string) {
      if (r.status === "fulfilled") return r.value;
      errors.push(name + ": " + message(r.reason));
      return [];
    }
    const visits = appointments(
      values(assigned, "Appointments"),
      values(home, "Home visits"),
      values(requested, "Requests"),
    );
    return { visits: markHolidayVisits(visits, values(holidays, "Holidays")), errors };
  },
  async transition(v, action) {
    if (v.homeVisitId && action.slug !== "decline") {
      await runHomeVisitAction(v.id, action);
    } else if (
      v.type === "Clinic" &&
      (action.slug === "accept" || action.slug === "decline")
    ) {
      await api.patch("/api/bookings/" + v.id + "/" + action.slug, {});
    } else throw new Error("No action available");
  },
  notes: (id) =>
    pages(async (page) => {
      const result = await fetchSessionNotes(id, { page, limit: 50 });
      return { rows: result.notes, totalPages: result.totalPages };
    }),
  record: async (id, body) => (await createSessionNote(id, body)).sessionNote,
  hours: () => list<Hours>("/api/availability", "slots"),
  addHours: async (entry) => {
    await api.post("/api/availability", entry);
  },
  removeHours: async (id) => {
    await api.del("/api/availability/" + id);
  },
};
