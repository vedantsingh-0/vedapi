import { listSpecialtiesQuerySchema } from "../schemas/specialty.js";
import type { Request, Response, NextFunction } from "express";
import {
  listSpecialties,
  getSpecialty,
  createSpecialty,
  updateSpecialty,
  deleteSpecialty,
  getMySpecialties,
  addMySpecialty,
  removeMySpecialty,
} from "../services/specialty.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "../../auth/middleware/rbac.js";
import type { RemovePhysiotherapistSpecialtyParam } from "../schemas/specialty.js";

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

// Public catalog endpoints
export async function listSpecialtiesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listSpecialties(listSpecialtiesQuerySchema.shape.query.parse(req.query));
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function getSpecialtyController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const specialty = await getSpecialty(req.params.id);
    res.json({ specialty });
  } catch (error) {
    next(error);
  }
}

// Platform admin catalog management
export async function createSpecialtyController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const specialty = await createSpecialty(req.body);
    res.status(201).json({ specialty });
  } catch (error) {
    next(error);
  }
}

export async function updateSpecialtyController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const specialty = await updateSpecialty(req.params.id, req.body);
    res.json({ specialty });
  } catch (error) {
    next(error);
  }
}

export async function deleteSpecialtyController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await deleteSpecialty(req.params.id);
    res.json({ message: "Specialty deleted" });
  } catch (error) {
    next(error);
  }
}

// Physiotherapist self-service endpoints
export async function getMySpecialtiesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const specialties = await getMySpecialties(reqUser);
    res.json({ specialties });
  } catch (error) {
    next(error);
  }
}

export async function addMySpecialtyController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const specialty = await addMySpecialty(reqUser, req.body);
    res.status(201).json({ specialty });
  } catch (error) {
    next(error);
  }
}

export async function removeMySpecialtyController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    await removeMySpecialty(reqUser, req.params as unknown as RemovePhysiotherapistSpecialtyParam);
    res.json({ message: "Specialty removed" });
  } catch (error) {
    next(error);
  }
}