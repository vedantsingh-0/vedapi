import type { Request, Response, NextFunction } from "express";
import {
  register,
  login,
  otpLogin,
  refresh,
  logout,
  logoutAll,
  getCurrentUser,
} from "../services/auth.js";
import { ApiError } from "../../../common/errors/api-error.js";
import {
  loginSchema,
  phoneLoginSchema,
  emailLoginSchema,
  registerSchema,
} from "../schemas/auth.js";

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
      accessToken: result.tokens.accessToken,
      refreshToken: result.tokens.refreshToken,
    });
  } catch (error) {
    next(error);
  }
}

export async function loginController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.headers["user-agent"];
    const ipAddress = req.ip || req.socket.remoteAddress;
    const result = await login(
      loginSchema.shape.body.parse(req.body),
      userAgent,
      ipAddress,
      req.path === "/staff/login",
    );

    sendSession(res, result);
  } catch (error) {
    next(error);
  }
}

export async function otpLoginController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const schema =
      req.path === "/email-login" ? emailLoginSchema : phoneLoginSchema;
    const result = await otpLogin(
      schema.shape.body.parse(req.body),
      req.headers["user-agent"],
      req.ip || req.socket.remoteAddress,
    );
    sendSession(res, result);
  } catch (error) {
    next(error);
  }
}

function sendSession(res: Response, result: Awaited<ReturnType<typeof login>>) {
  res.json({
    message: "Login successful",
    user: result.user,
    ...result.tokens,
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
      req.body.refreshToken,
      userAgent,
      ipAddress,
      req.path === "/staff/refresh",
    );

    res.json({
      message: "Token refreshed",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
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
    await logout(req.body.refreshToken);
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
