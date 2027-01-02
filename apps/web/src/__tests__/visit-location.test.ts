import { afterEach, expect, it, vi } from "vitest";
import { currentPosition, lookupArea } from "@/visits/location";

afterEach(() => vi.unstubAllGlobals());

it("does not look up an area when only a device pin is requested", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (ok: PositionCallback) =>
        ok({
          coords: { latitude: 25.28041, longitude: 82.99041, accuracy: 30 },
        } as GeolocationPosition),
    },
  });
  expect(await currentPosition()).toEqual({
    latitude: 25.28041,
    longitude: 82.99041,
  });
  expect(fetch).not.toHaveBeenCalled();
});

it("does not substitute an IP address when location permission is denied", async () => {
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (_: PositionCallback, fail: PositionErrorCallback) =>
        fail({ code: 1 } as GeolocationPositionError),
    },
  });
  await expect(currentPosition()).rejects.toThrow("Location blocked");
});

it("does not use an inaccurate position", async () => {
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (ok: PositionCallback) =>
        ok({
          coords: { latitude: 25, longitude: 82, accuracy: 700 },
        } as GeolocationPosition),
    },
  });
  await expect(currentPosition()).rejects.toThrow("too approximate");
});

it("only shares rounded coordinates for an explicit request and validates the PIN", async () => {
  const fetch = vi.fn(async (_url: URL, _options: RequestInit) =>
    Response.json({
      countryCode: "IN",
      principalSubdivision: "Uttar Pradesh",
      city: "Varanasi",
      locality: "Nagwa",
      postcode: "221005",
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  const coords = { latitude: 25.28041, longitude: 82.99041 };
  expect(await lookupArea(coords, signal)).toEqual({
    area: "Nagwa",
    city: "Varanasi",
    state: "Uttar Pradesh",
    pin: "221005",
  });
  const [url, options] = fetch.mock.calls[0];
  expect(url.searchParams.get("latitude")).toBe("25.280");
  expect(url.searchParams.get("longitude")).toBe("82.990");
  expect(options).toMatchObject({
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  fetch.mockResolvedValueOnce(
    Response.json({
      countryCode: "IN",
      principalSubdivision: "Uttar Pradesh",
      city: "Varanasi",
      locality: "Varanasi",
      postcode: "invalid",
    }),
  );
  expect(await lookupArea(coords, signal)).toMatchObject({ area: "", pin: "" });
  fetch.mockResolvedValueOnce(Response.json({ countryCode: "ZZ" }));
  expect(await lookupArea(coords, signal)).toBeNull();
});
