import type { Request, Response, NextFunction } from "express";
import {
  listAvailabilitySlots,
  createAvailabilitySlot,
  updateAvailabilitySlot,
  deleteAvailabilitySlot,
  listAvailabilityExceptions,
  createAvailabilityException,
  updateAvailabilityException,
  deleteAvailabilityException,
  checkAvailability,
} from "../services/availability.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "../../auth/middleware/rbac.js";
import type {
  AvailabilitySlotIdParam,
  AvailabilityExceptionIdParam} from "../schemas/availability.js";
import {
  checkAvailabilitySchema,
  listAvailabilitySlotsQuerySchema,
  listAvailabilityExceptionsQuerySchema,
} from "../schemas/availability.js";

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

// Availability slots
export async function getMyAvailabilityController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await listAvailabilitySlots(reqUser, listAvailabilitySlotsQuerySchema.shape.query.parse(req.query));
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function createMyAvailabilityController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const slot = await createAvailabilitySlot(reqUser, req.body);
    res.status(201).json({ slot });
  } catch (error) {
    next(error);
  }
}

export async function updateMyAvailabilityController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const slot = await updateAvailabilitySlot(reqUser, req.params as unknown as AvailabilitySlotIdParam, req.body);
    res.json({ slot });
  } catch (error) {
    next(error);
  }
}

export async function deleteMyAvailabilityController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    await deleteAvailabilitySlot(reqUser, req.params as unknown as AvailabilitySlotIdParam);
    res.json({ message: "Availability slot deleted" });
  } catch (error) {
    next(error);
  }
}

// Availability exceptions
export async function getMyExceptionsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await listAvailabilityExceptions(reqUser, listAvailabilityExceptionsQuerySchema.shape.query.parse(req.query));
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function createMyExceptionController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const exception = await createAvailabilityException(reqUser, req.body);
    res.status(201).json({ exception });
  } catch (error) {
    next(error);
  }
}

export async function updateMyExceptionController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const exception = await updateAvailabilityException(reqUser, req.params as unknown as AvailabilityExceptionIdParam, req.body);
    res.json({ exception });
  } catch (error) {
    next(error);
  }
}

export async function deleteMyExceptionController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    await deleteAvailabilityException(reqUser, req.params as unknown as AvailabilityExceptionIdParam);
    res.json({ message: "Availability exception deleted" });
  } catch (error) {
    next(error);
  }
}

// Availability check (public endpoint for booking engine)
export async function checkAvailabilityController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await checkAvailability(checkAvailabilitySchema.shape.query.parse(req.query));
    res.json(result);
  } catch (error) {
    next(error);
  }
}