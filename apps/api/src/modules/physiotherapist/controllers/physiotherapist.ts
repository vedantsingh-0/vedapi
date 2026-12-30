import { adminReviewVerificationSchema, listPhysiotherapistsQuerySchema } from "../schemas/physiotherapist.js";
import type { Request, Response, NextFunction } from "express";
import {
  getMyPhysiotherapistProfile,
  updateMyPhysiotherapistProfile,
  submitForVerification,
  getPhysiotherapistByIdForAuthorized,
  adminReviewVerification,
  listPhysiotherapists,
} from "../services/physiotherapist.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "../../auth/middleware/rbac.js";

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

export async function getMyProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const profile = await getMyPhysiotherapistProfile(reqUser);
    res.json({ physiotherapist: profile });
  } catch (error) {
    next(error);
  }
}

export async function updateMyProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const profile = await updateMyPhysiotherapistProfile(reqUser, req.body);
    res.json({ physiotherapist: profile });
  } catch (error) {
    next(error);
  }
}

export async function submitForVerificationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const profile = await submitForVerification(reqUser);
    res.json({ physiotherapist: profile });
  } catch (error) {
    next(error);
  }
}

export async function getPhysiotherapistController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const profile = await getPhysiotherapistByIdForAuthorized(req.params.id, reqUser);
    res.json({ physiotherapist: profile });
  } catch (error) {
    next(error);
  }
}

export async function adminReviewVerificationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const profile = await adminReviewVerification(req.params.id, adminReviewVerificationSchema.shape.body.parse(req.body), reqUser);
    res.json({ physiotherapist: profile });
  } catch (error) {
    next(error);
  }
}

export async function listPhysiotherapistsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const result = await listPhysiotherapists(listPhysiotherapistsQuerySchema.shape.query.parse(req.query), reqUser);
    res.json(result);
  } catch (error) {
    next(error);
  }
}