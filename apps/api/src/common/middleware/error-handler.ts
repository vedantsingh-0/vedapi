import type { Request, Response, NextFunction } from "express";
import { ApiError, formatErrorResponse } from "../errors/api-error.js";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  console.error(err);

  if (err instanceof ApiError) {
    res.status(err.statusCode).json(formatErrorResponse(err));
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((e) => ({
      field: e.path.join("."),
      message: e.message,
    }));
    res
      .status(400)
      .json(formatErrorResponse(ApiError.badRequest("VALIDATION_ERROR", "Invalid input", details)));
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      const target = err.meta?.target as string[] | undefined;
      const field = target?.[0] || "field";
      res
        .status(409)
        .json(
          formatErrorResponse(
            ApiError.conflict("DUPLICATE_ENTRY", `${field} already exists`),
          ),
        );
      return;
    }
  }

  res
    .status(500)
    .json(formatErrorResponse(ApiError.internal("INTERNAL_ERROR", "Internal server error")));
}