import { Request, Response, NextFunction } from "express";
import {
  createBooking,
  getPatientBookings,
  getBookingById,
  cancelBooking,
  rescheduleBooking,
  getPhysiotherapistRequests,
  getPhysiotherapistAssignedBookings,
  acceptBooking,
  declineBooking,
} from "@/modules/booking/services/booking.js";
import { ApiError } from "@/common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "@/modules/auth/middleware/rbac.js";
import { listBookingsQuerySchema } from "@/modules/booking/schemas/booking.js";

/**
 * Re-parse query with the validated schema: validate() middleware only checks
 * the query (its result is not written back), so req.query still holds raw
 * strings/undefined here. Parsing applies numeric coercion and page/limit
 * defaults, which the list services rely on.
 */
function listQuery(req: Request) {
  return listBookingsQuerySchema.shape.query.parse(req.query);
}

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

// Patient booking operations
export async function createBookingController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const idempotencyKey = req.headers["idempotency-key"] as string | undefined;
    const booking = await createBooking(req.body, reqUser, idempotencyKey);
    res.status(201).json({ booking });
  } catch (error) {
    next(error);
  }
}

export async function getMyBookingsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await getPatientBookings(listQuery(req), reqUser);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function getBookingController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const booking = await getBookingById(req.params as any, reqUser);
    res.json({ booking });
  } catch (error) {
    next(error);
  }
}

export async function cancelBookingController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const booking = await cancelBooking(req.params as any, req.body, reqUser);
    res.json({ booking });
  } catch (error) {
    next(error);
  }
}

export async function rescheduleBookingController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const booking = await rescheduleBooking(req.params as any, req.body, reqUser);
    res.json({ booking });
  } catch (error) {
    next(error);
  }
}

// Physiotherapist booking operations
export async function getPhysiotherapistRequestsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await getPhysiotherapistRequests(listQuery(req), reqUser);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function getPhysiotherapistAssignedBookingsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await getPhysiotherapistAssignedBookings(listQuery(req), reqUser);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function acceptBookingController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const booking = await acceptBooking(req.params as any, reqUser);
    res.json({ booking });
  } catch (error) {
    next(error);
  }
}

export async function declineBookingController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const booking = await declineBooking(req.params as any, req.body, reqUser);
    res.json({ booking });
  } catch (error) {
    next(error);
  }
}