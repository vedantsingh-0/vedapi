import { describe, expect, it, vi } from "vitest";
import { DayOfWeek, type Prisma } from "@prisma/client";
import {
  planStarts,
  rebookSchema,
} from "../../src/modules/booking/services/rebook.js";
import { repeatOpenings } from "../../src/modules/availability/services/discovery.js";

vi.mock("../../src/db.js", () => ({ prisma: {} }));
const slots = Array.from({ length: 20 }, (_, i) => ({
  date: new Date(Date.UTC(2035, 11, 30 + i * 2)).toISOString().slice(0, 10),
  startTime: "09:00",
}));
describe("Rebooking", () => {
  it("keeps the local time across midnight and year boundaries", () => {
    const times = planStarts(slots);
    expect(times[0].toISOString()).toBe("2035-12-30T03:30:00.000Z");
    expect(times[19].toISOString()).toBe("2036-02-06T03:30:00.000Z");
    expect(() => planStarts([slots[0], slots[0]])).toThrow();
    expect(() => planStarts([slots[0], slots[2]])).toThrow();
  });
  it("only accepts a short plan, not overrides of the original provider", () => {
    const valid = (body: object) =>
      rebookSchema.safeParse({
        params: { id: "c123456789012345678901234" },
        body,
      }).success;
    expect(valid({ slots })).toBe(true);
    expect(valid({ slots: [...slots, slots[0]] })).toBe(false);
    expect(valid({ slots: [] })).toBe(false);
    expect(valid({ slots, physiotherapistId: "other" })).toBe(false);
    expect(valid({ slots: [{ ...slots[0], startTime: "25:00" }] })).toBe(false);
  });
  it("checks individual dates for patient conflicts, therapist conflicts, leave and calls", async () => {
    const starts = planStarts(slots);
    const busy = (i: number) => ({
      scheduledStart: starts[i],
      scheduledEnd: new Date(+starts[i] + 45 * 60000),
    });
    const db = {
      availabilitySlot: {
        findMany: async () =>
          Object.values(DayOfWeek).map((dayOfWeek) => ({
            dayOfWeek,
            startTime: "09:00",
            endTime: "12:00",
          })),
      },
      availabilityException: {
        findMany: async () => [
          { date: new Date(slots[3].date), startTime: null, endTime: null },
        ],
      },
      booking: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([busy(1)])
          .mockResolvedValueOnce([busy(2)]),
      },
      introCall: { findMany: async () => [{ preferredAt: starts[4] }] },
    } as unknown as Prisma.TransactionClient;
    const result = await repeatOpenings(db, "physio", "patient", starts, 45);
    expect(result.map((s) => s.available)).toEqual([
      true,
      false,
      false,
      false,
      false,
      ...Array(15).fill(true),
    ]);
    expect(result[1].availableTimes).toContain("10:00");
    expect(result[1].availableTimes).not.toContain("09:00");
    expect(result[3].availableTimes).toEqual([]);
  });
});
