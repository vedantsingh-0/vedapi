import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findProviders,
  indiaDate,
  requestVisit,
  startInstant,
  visitStatus,
} from "../visits/api";

const choice = {
  serviceId: "service",
  patientAddressId: "address",
  date: "2027-01-03",
  startTime: "00:30",
};
afterEach(() => vi.unstubAllGlobals());
describe("patient booking", () => {
  it("uses the Indian date even when the UTC day is different", () => {
    const instant = startInstant(choice.date, choice.startTime);
    expect(instant).toEqual("2027-01-02T19:00:00.000Z");
    expect(indiaDate(Date.parse(instant))).toEqual(choice.date);
  });
  it("does not show an assigned visit as confirmed", () => {
    expect(visitStatus("ASSIGNED")).toEqual("Awaiting confirmation");
    expect(visitStatus("ACCEPTED")).toEqual("Confirmed");
  });
  it("searches and requests the same address, duration and time", async () => {
    const fetch = vi.fn(
      async (_url: string, _options: RequestInit) => new Response("{}"),
    );
    vi.stubGlobal("fetch", fetch);
    await findProviders(choice);
    await requestVisit(choice, "provider", "retry-key");
    const [url] = fetch.mock.calls[0];
    const search = new URL(url, "https://example.test").searchParams;
    expect(search.get("scheduledStart")).toBe("2027-01-02T19:00:00.000Z");
    const [path, opts] = fetch.mock.calls[1];
    expect(path).toBe("/api/bookings");
    expect(opts.headers).toMatchObject({ "Idempotency-Key": "retry-key" });
    const body = JSON.parse(String(opts.body));
    expect(body).toMatchObject({
      visitType: "HOME_VISIT",
      physiotherapistId: "provider",
      patientAddressId: search.get("patientAddressId"),
      serviceId: search.get("serviceId"),
      durationMinutes: Number(search.get("durationMinutes")),
      date: "2027-01-03T00:00:00.000Z",
      startTime: "00:30",
    });
  });
});
