import { Request, Response, NextFunction } from "express";
import { verifyAccessToken, AccessTokenPayload } from "../utils/tokens.js";
import { ApiError } from "../../../common/errors/api-error.js";

declare global {
  namespace Express {
    interface Request {
      user?: AccessTokenPayload;
      id?: string; // per-request correlation id (set by correlationId middleware)
    }
  }
}

export function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next(ApiError.unauthorized("UNAUTHORIZED", "Missing or invalid authorization header"));
    return;
  }

  const token = authHeader.substring(7);
  const payload = verifyAccessToken(token);

  if (!payload) {
    next(ApiError.unauthorized("TOKEN_EXPIRED", "Access token expired or invalid"));
    return;
  }

  req.user = payload;
  next();
}

export function optionalAuthenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next();
    return;
  }

  const token = authHeader.substring(7);
  const payload = verifyAccessToken(token);

  if (payload) {
    req.user = payload;
  }

  next();
}