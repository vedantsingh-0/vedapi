import type { Request, Response, NextFunction } from "express";
import {
  acceptHomeVisit,
  markHomeVisitOnTheWay,
  markHomeVisitArrived,
  startHomeVisitSession,
  completeHomeVisit,
  markHomeVisitNoShow,
  cancelHomeVisit,
  getMyHomeVisits,
  getMyHomeVisitById,
  getAssignedHomeVisits,
} from "../services/home-visit.js";
import { assignHomeVisit } from "../services/assignment.js";
import { findEligiblePhysiotherapists } from "../services/eligibility.js";
import { ApiError } from "../../../common/errors/api-error.js";
import {
  findEligibleProvidersSchema,
  listHomeVisitsQuerySchema,
} from "../schemas/home-visit.js";
import {
  getCurrentUserId,
  getCurrentUserRole,
  getCurrentUserClinicId,
} from "../../auth/middleware/rbac.js";

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

// ---------------------------------------------------------------------------
// Provider discovery
// ---------------------------------------------------------------------------

/**
 * GET /api/home-visits/eligible-providers
 * Returns only physiotherapists eligible for the requested home visit.
 * The patient's full address is never returned to providers.
 */
export async function getEligibleProvidersController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await findEligiblePhysiotherapists(
      findEligibleProvidersSchema.shape.query.parse(req.query),
      reqUser
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------

/**
 * PATCH /api/home-visits/:id/assign
 * Assigns an eligible physiotherapist to a REQUESTED home visit.
 * `:id` is the bookingId. physiotherapistId is taken from the validated body.
 */
export async function assignProviderController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await assignHomeVisit(
      req.params.id,
      req.body?.physiotherapistId,
      req.body?.assignmentNotes,
      reqUser
    );
    res.status(201).json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------------------
// Patient read operations
// ---------------------------------------------------------------------------

/**
 * GET /api/home-visits/me
 * Paginated list of home visits belonging to the authenticated patient.
 */
export async function getMyHomeVisitsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await getMyHomeVisits(
      listHomeVisitsQuerySchema.shape.query.parse(req.query),
      reqUser
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/home-visits/:id
 * Single home visit for the authenticated patient (IDOR-protected in service).
 */
export async function getMyHomeVisitByIdController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await getMyHomeVisitById(req.params.id, reqUser);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------------------
// Physiotherapist read operations
// ---------------------------------------------------------------------------

/**
 * GET /api/home-visits/assigned
 * Paginated list of home visits assigned to the authenticated physiotherapist.
 */
export async function getAssignedHomeVisitsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await getAssignedHomeVisits(
      listHomeVisitsQuerySchema.shape.query.parse(req.query),
      reqUser
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
}


// ---------------------------------------------------------------------------
// Physiotherapist lifecycle actions
// ---------------------------------------------------------------------------

/**
 * PATCH /api/home-visits/:id/accept
 * ASSIGNED → ACCEPTED (assigned physiotherapist only).
 */
export async function acceptHomeVisitController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await acceptHomeVisit(req.params.id, reqUser);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/home-visits/:id/on-the-way
 * ACCEPTED → ON_THE_WAY (assigned physiotherapist only).
 */
export async function markOnTheWayController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await markHomeVisitOnTheWay(req.params.id, reqUser);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/home-visits/:id/arrived
 * ON_THE_WAY → ARRIVED (assigned physiotherapist only).
 */
export async function markArrivedController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await markHomeVisitArrived(req.params.id, reqUser);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/home-visits/:id/start
 * ACCEPTED, ON_THE_WAY or ARRIVED → IN_SESSION (assigned physiotherapist only).
 */
export async function startSessionController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await startHomeVisitSession(req.params.id, reqUser);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/home-visits/:id/complete
 * IN_SESSION → COMPLETED (assigned physiotherapist only).
 */
export async function completeHomeVisitController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await completeHomeVisit(req.params.id, reqUser);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/home-visits/:id/no-show
 * Confirmed, unstarted home visit → NO_SHOW (assigned physiotherapist only, after scheduled start).
 */
export async function markNoShowController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await markHomeVisitNoShow(req.params.id, reqUser);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------

/**
 * PATCH /api/home-visits/:id/cancel
 * Cancels a home visit from an allowed state. Ownership/role is enforced
 * inside the service; the reason comes from the validated body.
 */
export async function cancelHomeVisitController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await cancelHomeVisit(req.params.id, reqUser, req.body?.reason);
    res.json({ homeVisit: result });
  } catch (error) {
    next(error);
  }
}
