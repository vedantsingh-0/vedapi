import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { api } from "@/api/client";
import { patientAPI } from "@/patient/gateway";
import { Rebook } from "@/patient/Rebook";
import {
  buildPlan,
  previousSlot,
  previewRebook,
  requestRebook,
} from "@/patient/rebook";

describe("Rebook", () => {
  const scheduledStart = "2026-12-31T20:30:00Z";
  const first = { date: "2027-01-01", startTime: "02:00" };
  it("prefills the prior Indian time and picks the next future date", () => {
    expect(
      previousSlot(scheduledStart, Date.parse("2026-12-31T19:00:00Z")),
    ).toEqual(first);
    expect(previousSlot(scheduledStart, Date.parse(scheduledStart))).toEqual({
      ...first,
      date: "2027-01-02",
    });
  });
  it("schedules 10 consecutive or 20 alternate days, including the first visit", () => {
    const daily = buildPlan(first, 10, 1);
    const alternate = buildPlan(first, 20, 2);
    expect(daily[9].date).toBe("2027-01-10");
    expect(alternate[19].date).toBe("2027-02-08");
    expect(alternate.every((s) => s.startTime === first.startTime)).toBe(true);
    expect(buildPlan(first, 21, 2)).toEqual([]);
    expect(buildPlan({ ...first, date: "" }, 1, 1)).toEqual([]);
  });
  it("shows the old time and asks for confirmation without submitting on open", () => {
    const html = renderToStaticMarkup(
      <Rebook
        visit={{
          bookingId: "a",
          type: "Clinic",
          status: "COMPLETED",
          booking: {
            service: { id: "service", name: "Knee visit" },
            durationMinutes: 45,
            scheduledStart,
            physiotherapist: { id: "p", displayName: "Example provider" },
            patientAddress: null,
          },
        }}
        gateway={patientAPI}
        booked={vi.fn()}
        close={vi.fn()}
        newVisit={vi.fn()}
      />,
    );
    expect(html).toContain("Previous time:");
    expect(html).toContain('value="02:00"');
    expect(html).toContain("Confirm request");
    expect(html).toContain("disabled");
  });
  it("previews before sending a single keyed request for all dates", async () => {
    const stub = vi.spyOn(api, "post").mockResolvedValue({});
    const slots = buildPlan(first, 10, 1);
    try {
      await previewRebook("a", slots);
      expect(stub).toHaveBeenCalledWith("/api/bookings/a/rebook/availability", {
        slots,
      });
      await requestRebook("a", slots, "key");
      expect(stub).toHaveBeenCalledWith(
        "/api/bookings/a/rebook",
        { slots },
        true,
        "key",
      );
      expect(stub).toHaveBeenCalledTimes(2);
    } finally {
      stub.mockRestore();
    }
  });
});
