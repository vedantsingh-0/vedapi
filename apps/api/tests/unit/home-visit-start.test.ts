import { beforeEach, describe, expect, it, vi } from "vitest";
import { startHomeVisitSession } from "../../src/modules/home-visit/services/home-visit.js";

const db = vi.hoisted(() => ({
  physiotherapist: { findUnique: vi.fn() },
  homeVisit: { findUnique: vi.fn(), updateMany: vi.fn() },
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
    booking: { status: bookingStatus, physiotherapistId: "provider" },
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  db.physiotherapist.findUnique.mockResolvedValue({ id: "provider" });
  db.$transaction.mockImplementation((action) => action(db));
  db.homeVisit.updateMany.mockResolvedValue({ count: 1 });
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
