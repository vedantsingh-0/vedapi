import type { Request, Response, NextFunction } from "express";
import type { ZodType} from "zod";
import { ZodError } from "zod";
import { ApiError } from "../errors/api-error.js";

export function validate(schema: ZodType) {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      });
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const details = error.issues.map((e) => ({
          field: e.path.join("."),
          message: e.message,
        }));
        next(ApiError.badRequest("VALIDATION_ERROR", "Invalid input", details));
      } else {
        next(error);
      }
    }
  };
}