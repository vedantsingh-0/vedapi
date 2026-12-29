import { createPrivateKey, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { ApiError } from "../../common/errors/api-error.js";

export function broadcastConfig() {
  const mode = process.env.VEDAPI_TRACKING_MODE;
  if (mode === "local" || (!mode && process.env.NODE_ENV !== "production"))
    return null;
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const jwk = process.env.SUPABASE_SIGNING_JWK;
  if (
    mode !== "broadcast" ||
    !url ||
    !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) ||
    !key?.startsWith("sb_publishable_") ||
    !jwk
  ) {
    throw new ApiError(
      503,
      "TRACKING_NOT_CONFIGURED",
      "Live tracking is not configured.",
    );
  }
  return { url, key, jwk };
}

export function grant(
  config: NonNullable<ReturnType<typeof broadcastConfig>>,
  booking: string,
  actor: string,
  sender: boolean,
  started: Date,
) {
  const topic = "vedapi:trip:" + booking;
  const expires = Math.min(
    Math.floor(Date.now() / 1000) + 60,
    Math.floor((started.getTime() + 7200000) / 1000),
  );
  if (expires <= Date.now() / 1000) {
    throw ApiError.conflict(
      "TRACKING_CLOSED",
      "The tracking window has ended.",
    );
  }
  try {
    const jwk = JSON.parse(config.jwk);
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.kid || !jwk.d)
      throw new Error();
    const key = createPrivateKey({ key: jwk, format: "jwk" });
    const token = jwt.sign(
      {
        sub: randomUUID(),
        role: "authenticated",
        aud: "authenticated",
        iss: config.url + "/auth/v1",
        exp: expires,
        vedapi_visit: booking,
        vedapi_actor: actor,
        vedapi_access: sender ? "send" : "receive",
      },
      key,
      { algorithm: "ES256", keyid: jwk.kid },
    );
    return {
      url: config.url,
      key: config.key,
      topic,
      token,
      sender,
      expires: expires * 1000,
    };
  } catch {
    throw new ApiError(
      503,
      "TRACKING_NOT_CONFIGURED",
      "Live tracking is unavailable.",
    );
  }
}
