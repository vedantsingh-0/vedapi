import { Request, Response, NextFunction } from "express";
import {
  createSessionNote,
  getSessionNotesByBookingId,
} from "@/modules/booking/services/session-notes.js";
import { ApiError } from "@/common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "@/modules/auth/middleware/rbac.js";
import { listSessionNotesQuerySchema } from "../schemas/booking.js";
import type { CreateSessionNoteInput } from "../schemas/booking.js";

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

export async function createSessionNoteController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const note = await createSessionNote(
      req.params.id,
      req.body as CreateSessionNoteInput,
      reqUser
    );
    res.status(201).json({ sessionNote: note });
  } catch (error) {
    next(error);
  }
}

export async function getSessionNotesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    // Re-parse to apply defaults/coercion: the validate() middleware only checks
    // the query (its result is not written back), so req.query still holds raw
    // strings or missing params here.
    const query = listSessionNotesQuerySchema.shape.query.parse(req.query);
    const result = await getSessionNotesByBookingId(req.params.id, query, reqUser);
    res.json(result);
  } catch (error) {
    next(error);
  }
}
