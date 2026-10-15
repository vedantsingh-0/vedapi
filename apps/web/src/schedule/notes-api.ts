/**
 * Session Notes API calls against the REAL backend endpoints:
 *
 *  POST /api/bookings/:id/session-notes  (create)
 *  GET  /api/bookings/:id/session-notes   (list)
 */
import { api } from "@/api/client";

/**
 * Mirrors the API contract `CreateSessionNoteInput`
 * (apps/api/src/modules/booking/schemas/booking.ts — createSessionNoteSchema.body).
 * Defined locally: the web app must not import across workspace boundaries.
 */
export interface CreateSessionNoteInput {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
}

export interface SessionNote {
  id: string;
  bookingId: string;
  authorUserId: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionNotesResponse {
  notes: SessionNote[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function createSessionNote(
  bookingId: string,
  input: CreateSessionNoteInput
): Promise<{ sessionNote: SessionNote }> {
  return api.post<{ sessionNote: SessionNote }>(`/api/bookings/${bookingId}/session-notes`, input);
}

export interface ListSessionNotesQuery {
  page?: number;
  limit?: number;
}

export async function fetchSessionNotes(
  bookingId: string,
  query?: ListSessionNotesQuery
): Promise<{ notes: SessionNote[]; total: number; page: number; limit: number; totalPages: number }> {
  const params = new URLSearchParams();
  if (query?.page) params.set("page", query.page.toString());
  if (query?.limit) params.set("limit", query.limit.toString());
  return api.get<{ notes: SessionNote[]; total: number; page: number; limit: number; totalPages: number }>(
    `/api/bookings/${bookingId}/session-notes?${params.toString()}`
  );
}
