import { describe, it, expect, vi, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  appointments,
  markHolidayVisits,
  actions,
  daysInGrid,
  dayKey,
  shift,
  patients,
  summary,
  findMatches,
  writable,
} from "../workspace/model";
import { live } from "../workspace/gateway";
import { VisitList } from "../workspace/ui";
import type { AssignedBooking, AssignedHomeVisit } from "../schedule/types";

const patient = { id: "patient1", firstName: "Anil", lastName: "Singh" };
const clinic: AssignedBooking = {
  id: "clinic",
  patient,
  visitType: "CLINIC_VISIT",
  status: "CONFIRMED",
  scheduledStart: "2026-12-31T20:30:00Z",
  scheduledEnd: "2026-12-31T21:00:00Z",
  durationMinutes: 30,
  service: { id: "s", name: "Check-up", visitType: "CLINIC_VISIT" },
};
const home: AssignedBooking = {
  ...clinic,
  id: "booking1",
  visitType: "HOME_VISIT",
  status: "ACCEPTED",
  scheduledStart: "2026-12-31T19:00:00Z",
  service: { id: "s2", name: "Mobility", visitType: "HOME_VISIT" },
};
const assigned: AssignedHomeVisit = {
  id: "visit1",
  bookingId: home.id,
  status: "ASSIGNED",
  booking: { ...home, patient, patientAddress: null, service: home.service! },
  assignedAt: null,
  acceptedAt: null,
  onTheWayAt: null,
  arrivedAt: null,
  sessionStartAt: null,
  sessionEndAt: null,
  completedAt: null,
  cancellationReason: null,
  createdAt: home.scheduledStart,
  updatedAt: home.scheduledStart,
};
const visits = appointments([clinic, home], [assigned], []);
afterEach(() => vi.unstubAllGlobals());
describe("Therapist workspace", () => {
  it("blocks actions for holiday slots in IST without hiding completed visits", () => {
    const [a,b,c] = markHolidayVisits([...visits,{ ...visits[0], status:"COMPLETED" }], ["2027-01-01"]);
    expect([a.status,b.status,c.status]).toEqual(["HOLIDAY","HOLIDAY","COMPLETED"]);
    expect(actions(a)).toEqual([]);
    expect(writable(a)).toBe(false);
    expect(renderToStaticMarkup(<VisitList visits={[a]} open={vi.fn()} />)).toContain("Awaiting reassignment");
  });
  it("groups by IST and shows the correct date when a visit crosses the UTC year boundary", () => {
    expect(dayKey(home.scheduledStart)).toBe("2027-01-01");
    expect(shift("2027-01-01", -1)).toBe("2026-12-31");
    expect(daysInGrid("2027-01-01")[0]).toBe("2026-12-28");
    expect(daysInGrid("2027-01-01")).toContain("2027-01-31");
  });
  it("prefers the assigned home visit status over the generic booking and de-duplicates by booking ID", () => {
    expect(visits.map((v) => v.id)).toEqual(["booking1", "clinic"]);
    expect(visits[0].status).toBe("ASSIGNED");
    expect(actions(visits[0]).map((a) => a.slug)).toEqual(["accept"]);
    expect(summary(visits)).toEqual({ total: 2, done: 0, home: 1, clinic: 1 });
  });
  it("groups people by patient ID and searches only assigned visit data", () => {
    expect(patients(visits)).toHaveLength(1);
    expect(findMatches(visits, "  moBILIty ")).toEqual([visits[0]]);
    expect(
      patients([
        ...visits,
        { ...visits[0], patient: { ...patient, id: "patient2" } },
      ]),
    ).toHaveLength(2);
  });
  it("limits actions and note writing according to the real booking status", () => {
    expect(actions(visits[1])).toEqual([]);
    expect(
      actions({ ...visits[1], status: "REQUESTED" }).map((a) => a.slug),
    ).toEqual(["accept", "decline"]);
    expect(writable({ ...visits[0], bookingStatus: "CANCELLED" })).toBe(false);
    expect(writable({ ...visits[0], bookingStatus: "COMPLETED" })).toBe(true);
  });
  it("shows bookable rows and a clear empty state without fabricated patient details", () => {
    const html = renderToStaticMarkup(
      <VisitList visits={visits} open={vi.fn()} />,
    );
    expect(html).toContain("Anil Singh");
    expect(html).toContain("New request");
    expect(html).toContain("12:30 AM");
    expect(
      renderToStaticMarkup(<VisitList visits={[]} open={vi.fn()} />),
    ).toContain("No appointments");
  });
  it("sends an explicit confirmation for an overdue home visit using the booking ID", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const visit = { ...visits[0], status: "ACCEPTED", bookingStatus: "CONFIRMED" };
    const missed = actions(visit, true).find((a) => a.slug === "no-show")!;
    expect(missed.label).toBe("Patient not available");
    await live.transition(visit, missed);
    expect(fetch).toHaveBeenCalledWith("/api/home-visits/booking1/no-show",
      expect.objectContaining({ method: "PATCH", body: '{"confirmNoShow":true}' }));
  });
  it("sends home visit actions using the booking ID, never the home visit ID", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    await live.transition(visits[0], actions(visits[0])[0]);
    expect(fetch).toHaveBeenCalledWith(
      "/api/home-visits/booking1/accept",
      expect.objectContaining({ method: "PATCH" }),
    );
  });
  it("loads every page and preserves appointments when a different feed fails", async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.includes("holidays")) return Response.json({holidays:[]});
      if (url.includes("home-visits"))
        return new Response("{}", { status: 503 });
      if (url.includes("requests"))
        return Response.json({ bookings: [], totalPages: 0 });
      return Response.json({
        bookings: [url.includes("page=1&") ? clinic : home],
        totalPages: 2,
      });
    });
    vi.stubGlobal("fetch", fetch);
    const data = await live.schedule();
    expect(data.errors).toHaveLength(1);
    expect(data.visits).toHaveLength(2);
    expect(data.visits[0].homeVisitId).toBeUndefined();
    expect(actions(data.visits[0])).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(5);
  });
});
