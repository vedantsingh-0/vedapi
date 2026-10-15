import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Mock the API client so submission success/failure behavior can be asserted
// without a DOM/network layer (no new test dependencies).
vi.mock("@/api/client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import { api } from "@/api/client";
import { createSessionNote, fetchSessionNotes } from "../schedule/notes-api";
import { SessionNoteForm } from "../components/SessionNoteForm";

const noteInput = {
  subjective: "S: reports pain",
  objective: "O: ROM improved",
  assessment: "A: progressing",
  plan: "P: continue exercises",
};

const notePayload = {
  sessionNote: {
    id: "note-1",
    bookingId: "booking-1",
    authorUserId: "user-1",
    ...noteInput,
    createdAt: "2026-06-15T10:00:00.000Z",
    updatedAt: "2026-06-15T10:00:00.000Z",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createSessionNote submission", () => {
  it("success: posts to the real endpoint with the note body and returns the payload", async () => {
    vi.mocked(api.post).mockResolvedValue(notePayload);
    const result = await createSessionNote("booking-1", noteInput);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith("/api/bookings/booking-1/session-notes", noteInput);
    expect(result).toEqual(notePayload);
  });

  it("failure: the API error propagates - no fabricated successful response", async () => {
    const failure = new Error("save failed");
    vi.mocked(api.post).mockRejectedValue(failure);
    await expect(createSessionNote("booking-1", noteInput)).rejects.toThrow("save failed");
    // The submission was actually attempted against the real endpoint.
    expect(api.post).toHaveBeenCalledWith("/api/bookings/booking-1/session-notes", noteInput);
    // And only one rejection is surfaced (no swallowed/duplicated result).
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});

describe("fetchSessionNotes retrieval", () => {
  it("success: builds the real URL with explicit pagination", async () => {
    const payload = { notes: [], total: 0, page: 2, limit: 5, totalPages: 0 };
    vi.mocked(api.get).mockResolvedValue(payload);
    const result = await fetchSessionNotes("booking-1", { page: 2, limit: 5 });
    expect(api.get).toHaveBeenCalledWith("/api/bookings/booking-1/session-notes?page=2&limit=5");
    expect(result).toEqual(payload);
  });

  it("success: works without query params (schedule default path)", async () => {
    const payload = { notes: [notePayload.sessionNote], total: 1, page: 1, limit: 20, totalPages: 1 };
    vi.mocked(api.get).mockResolvedValue(payload);
    const result = await fetchSessionNotes("booking-1");
    expect(api.get).toHaveBeenCalledWith("/api/bookings/booking-1/session-notes?");
    expect(result.notes).toHaveLength(1);
  });

  it("failure: the API error propagates instead of an empty success", async () => {
    const failure = new Error("network down");
    vi.mocked(api.get).mockRejectedValue(failure);
    await expect(fetchSessionNotes("booking-1")).rejects.toThrow("network down");
  });
});

describe("SessionNoteForm submission UI (static markup)", () => {
  it("renders all four clinical fields with save and cancel controls", () => {
    const html = renderToStaticMarkup(
      <SessionNoteForm onSave={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(html.match(/<textarea/g)?.length).toBe(4);
    for (const label of ["Subjective", "Objective", "Assessment", "Plan"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("Save Note");
    expect(html).toContain("Cancel");
  });

  it("disabled state disables the submit control (double-submit guard)", () => {
    const html = renderToStaticMarkup(
      <SessionNoteForm onSave={vi.fn()} onCancel={vi.fn()} disabled />,
    );
    const saveButton = html.slice(html.indexOf("Save Note") - 260, html.indexOf("Save Note"));
    expect(saveButton).toContain("disabled");
  });
});
