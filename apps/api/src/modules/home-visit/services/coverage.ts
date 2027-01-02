import { ApiError } from "../../../common/errors/api-error.js";

const zones = [
  ["Nagwa"],
  ["Bhulanpur"],
  ["DLW", "BLW", "Diesel Locomotive Works", "Banaras Locomotive Works"],
  ["Chitaipur"],
  ["Manduadih", "Maduwadih", "Manduwadih"],
  ["Mahmoorganj", "Mahmorganj"],
];

function normalize(value: string) {
  return value.toLowerCase().replace(/[\s.-]+/g, "");
}

export function homeVisitZone(address: {
  city: string;
  state: string;
  locality: string | null;
}): string | null {
  if (normalize(address.city) !== "varanasi" ||
      !["uttarpradesh", "up"].includes(normalize(address.state))) return null;
  const locality = normalize(address.locality ?? "");
  return zones.find((names) => names.some((name) => normalize(name) === locality))?.[0] ?? null;
}

export function requireHomeVisitZone(address: Parameters<typeof homeVisitZone>[0]) {
  const zone = homeVisitZone(address);
  if (!zone) {
    throw ApiError.badRequest(
      "AREA_COMING_SOON",
      "Coming soon: home visits are not yet available at this address. Choose another address or book a clinic visit.",
    );
  }
  return zone;
}
