import { createHmac } from "node:crypto";
import type { RequestHandler } from "express";
import { ApiError } from "../../../common/errors/api-error.js";
import { emailAddress, mobile } from "../schemas/contact.js";

// One Railway replica. Do not trust caller-supplied forwarding headers.
// The delivery budget is persistent in Postgres, independent of these limits.
const buckets = new Map<string, { n: number; until: number }>();
const minute = 60_000;
function take(key: string, limit: number, duration: number) {
  const now = Date.now();
  const previous = buckets.get(key);
  if (previous && previous.until > now) {
    if (previous.n >= limit) return false;
    previous.n++;
    return true;
  }
  if (buckets.size >= 10_000) {
    for (const [id, value] of buckets)
      if (value.until <= now) buckets.delete(id);
    if (buckets.size >= 10_000) return false;
  }
  buckets.set(key, { n: 1, until: now + duration });
  return true;
}

export const limitAttempts = limit("attempt", 12);
export const limitSignup = limit("signup", 20);

function limit(scope: string, maximum: number): RequestHandler {
  return (req, res, next) => {
    const contact =
      mobile.safeParse(req.body?.phone).data ??
      emailAddress.safeParse(req.body?.email).data;
    const from = req.socket.remoteAddress ?? "unknown";
    const key = createHmac("sha256", process.env.JWT_SECRET!)
      .update(scope + ":" + (contact ?? from))
      .digest("hex");
    if (take("total", 180, minute) && take(key, maximum, 5 * minute))
      return next();
    res.set("Retry-After", "300");
    next(
      new ApiError(
        429,
        "AUTH_LIMIT",
        "Too many attempts. Please try again in five minutes.",
      ),
    );
  };
}
