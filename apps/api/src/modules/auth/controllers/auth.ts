import type { Request, Response, NextFunction } from "express";
import {
  register,
  staffLogin,
  otpLogin,
  refresh,
  logout,
  logoutAll,
  getCurrentUser,
} from "../services/auth.js";
import { ApiError } from "../../../common/errors/api-error.js";
import {
  loginSchema,
  staffLoginSchema,
  emailLoginSchema,
  registerSchema,
} from "../schemas/auth.js";

// Each tab stores only a selector. Its session cookie is sent exclusively
// to the matching rotation/logout path, not with normal API calls.
const secure =
  process.env.NODE_ENV !== "development" ||
  process.env.VEDAPI_STAGING === "true";
const cookieName = secure ? "__Secure-vedapi-refresh" : "vedapi-local-refresh";
function options(sessionId: string) {
  return {
    path: "/api/auth/session/" + sessionId,
    secure,
    httpOnly: true,
    sameSite: "strict" as const,
  };
}
function issue(
  res: Response,
  tokens: { accessToken: string; refreshToken: string; sessionId: string },
) {
  const { sessionId } = tokens;
  res.cookie(cookieName, tokens.refreshToken, options(sessionId));
  return { accessToken: tokens.accessToken, sessionId };
}
function readSession(req: Request) {
  const values = (req.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(cookieName + "="));
  if (values.length !== 1)
    throw ApiError.unauthorized("INVALID_REFRESH_TOKEN", "Sign in again.");
  return values[0].slice(cookieName.length + 1);
}

export async function registerController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.headers["user-agent"];
    const ipAddress = req.ip || req.socket.remoteAddress;
    const input = registerSchema.shape.body.parse(req.body);
    const result = await register(input, userAgent, ipAddress);
    if (!result.tokens) {
      res.status(201).json({
        message: "Application submitted for verification",
        user: result.user,
      });
      return;
    }

    res.status(201).json({
      message: "Registration successful",
      user: result.user,
      ...issue(res, result.tokens),
    });
  } catch (error) {
    next(error);
  }
}

export async function staffLoginController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    sendSession(
      res,
      await staffLogin(
        staffLoginSchema.shape.body.parse(req.body),
        req.headers["user-agent"],
        req.ip || req.socket.remoteAddress,
      ),
    );
  } catch (error) {
    next(error);
  }
}

export async function otpLoginController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const schema = req.route.path === "/login" ? loginSchema : emailLoginSchema;
    sendSession(
      res,
      await otpLogin(
        schema.shape.body.parse(req.body),
        req.headers["user-agent"],
        req.ip || req.socket.remoteAddress,
      ),
    );
  } catch (error) {
    next(error);
  }
}

function sendSession(
  res: Response,
  result: Awaited<ReturnType<typeof otpLogin>>,
) {
  res.json({
    message: "Login successful",
    user: result.user,
    ...issue(res, result.tokens),
  });
}

export async function refreshController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.headers["user-agent"];
    const ipAddress = req.ip || req.socket.remoteAddress;
    const tokens = await refresh(
      readSession(req),
      String(req.params.sessionId),
      userAgent,
      ipAddress,
      req.route.path.endsWith("/staff/refresh"),
    );

    res.json({
      message: "Token refreshed",
      ...issue(res, tokens),
    });
  } catch (error) {
    next(error);
  }
}

export async function logoutController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    res.clearCookie(cookieName, options(String(req.params.sessionId)));
    await logout(readSession(req), String(req.params.sessionId));
    res.json({ message: "Logged out successfully" });
  } catch (error) {
    next(error);
  }
}

export async function logoutAllController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
    }
    await logoutAll(req.user.sub);
    res.json({ message: "Logged out from all devices" });
  } catch (error) {
    next(error);
  }
}

export async function meController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
    }
    const user = await getCurrentUser(req.user.sub);
    if (!user) {
      throw ApiError.notFound("USER_NOT_FOUND", "User not found");
    }
    res.json({ user });
  } catch (error) {
    next(error);
  }
}
