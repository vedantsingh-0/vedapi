import { randomUUID } from "crypto";
import type { Request, Response, NextFunction } from "express";

// Request.id is declared once in modules/auth/middleware/auth.ts (global augment).

/**
 * Assigns a per-request correlation id.
 *
 * A fresh id is always generated with crypto.randomUUID(); a client-supplied
 * X-Request-Id is NEVER trusted as the authoritative value (it could collide,
 * leak, or be attacker-controlled). The generated id is exposed back on the
 * X-Request-Id response header for log correlation. No request payload or
 * patient data is involved.
 */
export function correlationId(req: Request, res: Response, next: NextFunction): void {
  const requestId = randomUUID();
  req.id = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
}
