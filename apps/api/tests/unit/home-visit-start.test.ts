import { beforeEach, describe, expect, it, vi } from "vitest";
import { startHomeVisitSession, markHomeVisitNoShow } from "../../src/modules/home-visit/services/home-visit.js";

const db = vi.hoisted(() => ({
  physiotherapist: { findUnique: vi.fn() },
  homeVisit: { findUnique: vi.fn(), updateMany: vi.fn() },
  booking: { updateMany: vi.fn(), findFirst: vi.fn() },
  availabilityException: { findFirst: vi.fn() },
  $queryRaw: vi.fn(),
  bookingStatusHistory: { create: vi.fn() },
  homeVisitStatusHistory: { create: vi.fn() },
  $transaction: vi.fn(),
}));
const clearPoint = vi.hoisted(() => vi.fn());
vi.mock("../../src/db.js", () => ({ prisma: db }));
vi.mock("../../src/modules/tracking/routes.js", () => ({ clearPoint }));

const actor = { sub: "physio", role: "PHYSIOTHERAPIST", clinicId: null };
const start = () => startHomeVisitSession("booking", actor);
function visit(status: string, bookingStatus = "CONFIRMED") {
  db.homeVisit.findUnique.mockResolvedValue({
    id: "visit",
    status,
    sessionStartAt: null,
    booking: { status: bookingStatus, physiotherapistId: "provider", scheduledStart: new Date(0) },
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  db.physiotherapist.findUnique.mockResolvedValue({ id: "provider" });
  db.$transaction.mockImplementation((action) => action(db));
  db.homeVisit.updateMany.mockResolvedValue({ count: 1 });
  db.booking.updateMany.mockResolvedValue({ count: 1 });
  db.booking.findFirst.mockResolvedValue({ scheduledStart: new Date(0) });
  db.availabilityException.findFirst.mockResolvedValue(null);
  visit("ACCEPTED");
});
describe("Starting a home session", () => {
  it.each(["ACCEPTED", "ON_THE_WAY", "ARRIVED"])(
    "starts directly from %s",
    async (status) => {
      visit(status);
      const result = await start();
      expect(result.status).toBe("IN_SESSION");
      expect(db.homeVisit.updateMany).toHaveBeenCalledWith({
        where: {
          bookingId: "booking",
          status,
          booking: { status: "CONFIRMED", physiotherapistId: "provider" },
        },
        data: { status: "IN_SESSION", sessionStartAt: result.sessionStartAt },
      });
      expect(db.homeVisitStatusHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: status,
          toStatus: "IN_SESSION",
          changedByUserId: actor.sub,
        }),
      });
      expect(clearPoint).toHaveBeenCalledWith("booking");
    },
  );
  it("does not start a visit during a holiday or after reassignment", async () => {
    db.availabilityException.findFirst.mockResolvedValueOnce({ id: "holiday" });
    await expect(start()).rejects.toMatchObject({ code: "HOLIDAY" });
    db.booking.findFirst.mockResolvedValueOnce(null);
    await expect(start()).rejects.toMatchObject({ code: "ASSIGNMENT_CHANGED" });
    expect(db.homeVisit.updateMany).not.toHaveBeenCalled();
  });
  it("rejects other users and other clinicians", async () => {
    await expect(
      startHomeVisitSession("booking", { ...actor, role: "PATIENT" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    db.physiotherapist.findUnique.mockResolvedValue({ id: "other" });
    await expect(start()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it("does not start a visit with a cancelled booking or an unaccepted request", async () => {
    visit("ACCEPTED", "CANCELLED");
    await expect(start()).rejects.toMatchObject({ code: "INVALID_STATUS" });
    visit("ASSIGNED");
    await expect(start()).rejects.toMatchObject({ code: "INVALID_STATUS" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it("does not log a second start after losing a concurrent update", async () => {
    db.homeVisit.updateMany.mockResolvedValue({ count: 0 });
    await expect(start()).rejects.toMatchObject({ code: "STATUS_CHANGED" });
    expect(db.homeVisitStatusHistory.create).not.toHaveBeenCalled();
    expect(clearPoint).not.toHaveBeenCalled();
  });
});

describe("Confirming a missed visit", () => {
  const missed = () => markHomeVisitNoShow("booking", actor);
  it.each(["ACCEPTED", "ON_THE_WAY", "ARRIVED"])("records the true previous status %s", async (status) => {
    visit(status);
    expect(await missed()).toMatchObject({ status: "NO_SHOW" });
    expect(db.homeVisitStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: status, toStatus: "NO_SHOW" }),
    });
    expect(db.bookingStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: "CONFIRMED", toStatus: "NO_SHOW" }),
    });
    expect(clearPoint).toHaveBeenCalledWith("booking");
  });
  it("rejects early reports, other clinicians and started visits before any write", async () => {
    db.homeVisit.findUnique.mockResolvedValueOnce({
      id: "visit", status: "ACCEPTED", sessionStartAt: null,
      booking: { status: "CONFIRMED", physiotherapistId: "provider", scheduledStart: new Date(Date.now() + 60_000) },
    });
    await expect(missed()).rejects.toMatchObject({ code: "VISIT_NOT_DUE" });
    visit("IN_SESSION");
    await expect(missed()).rejects.toMatchObject({ code: "INVALID_HOME_VISIT_TRANSITION" });
    db.physiotherapist.findUnique.mockResolvedValue({ id: "someone-else" });
    await expect(missed()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it.each(["homeVisit", "booking"] as const)("does not publish a missed visit after a competing %s update", async (model) => {
    db[model].updateMany.mockResolvedValue({ count: 0 });
    await expect(missed()).rejects.toMatchObject({ code: "STATUS_CHANGED" });
    expect(db.homeVisitStatusHistory.create).not.toHaveBeenCalled();
    expect(db.bookingStatusHistory.create).not.toHaveBeenCalled();
    expect(clearPoint).not.toHaveBeenCalled();
  });
});
