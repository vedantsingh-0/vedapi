export type Area = { area: string; city: string; state: string; pin: string };
export type Position = { latitude: number; longitude: number };

export function currentPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(
        new Error(
          "Location isn’t available in this browser. Enter your address manually.",
        ),
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const { latitude, longitude, accuracy } = coords;
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          Math.abs(latitude) > 90 ||
          Math.abs(longitude) > 180 ||
          !Number.isFinite(accuracy) ||
          accuracy < 0 ||
          accuracy > 200
        ) {
          reject(
            new Error(
              "Location is too approximate. Try again with precise location enabled, or enter the address manually.",
            ),
          );
          return;
        }
        resolve({ latitude, longitude });
      },
      (error) =>
        reject(
          new Error(
            error.code === 1
              ? "Location blocked. Allow location for Vedapi in your browser’s site settings, or enter your address manually."
              : "We couldn’t get your location. Turn on device location and retry, or enter your address manually.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  });
}

function field(value: unknown) {
  return typeof value === "string" && value.trim().length <= 100
    ? value.trim()
    : "";
}

// Only called after the user opts in and obtains a fresh device position.
// Never send a stored address, saved pin, identity or clinical information.
export async function lookupArea(
  position: Position,
  signal: AbortSignal,
): Promise<Area | null> {
  const url = new URL(
    "https://api.bigdatacloud.net/data/reverse-geocode-client",
  );
  url.searchParams.set("latitude", position.latitude.toFixed(3));
  url.searchParams.set("longitude", position.longitude.toFixed(3));
  url.searchParams.set("localityLanguage", "en");
  const result = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!result.ok) return null;
  const info = await result.json();
  if (info?.countryCode !== "IN") return null;
  const area = field(info.locality);
  const city = field(info.city);
  const state = field(info.principalSubdivision);
  const pin = field(info.postcode);
  if (!city || !state) return null;
  return {
    area: area.toLowerCase() !== city.toLowerCase() ? area : "",
    city,
    state,
    pin: /^[1-9]\d{5}$/.test(pin) ? pin : "",
  };
}
