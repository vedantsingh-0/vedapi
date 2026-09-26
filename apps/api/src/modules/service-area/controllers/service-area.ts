import { Request, Response, NextFunction } from "express";
import {
  listServiceAreas,
  getServiceArea,
  createServiceArea,
  updateServiceArea,
  deleteServiceArea,
  getMyServiceAreas,
} from "@/modules/service-area/services/service-area.js";
import { ApiError } from "@/common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "@/modules/auth/middleware/rbac.js";
import { ServiceAreaIdParam } from "@/modules/service-area/schemas/service-area.js";

function getReqUser(req: Request): { sub: string; role: string; clinicId: string | null } {
  const userId = getCurrentUserId(req);
  const role = getCurrentUserRole(req);
  const clinicId = getCurrentUserClinicId(req);

  if (!userId || !role) {
    throw ApiError.unauthorized("UNAUTHORIZED", "Authentication required");
  }

  return { sub: userId, role, clinicId };
}

// Physiotherapist self-service endpoints
export async function getMyServiceAreasController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const serviceAreas = await getMyServiceAreas(reqUser);
    res.json({ serviceAreas });
  } catch (error) {
    next(error);
  }
}

export async function createMyServiceAreaController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const serviceArea = await createServiceArea(reqUser, req.body);
    res.status(201).json({ serviceArea });
  } catch (error) {
    next(error);
  }
}

export async function getServiceAreaController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const serviceArea = await getServiceArea(req.params.id);

    // Only allow viewing own service areas
    const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);
    if (serviceArea.physiotherapistId !== physiotherapistId) {
      throw ApiError.forbidden("FORBIDDEN", "Cannot access another physiotherapist's service area");
    }

    res.json({ serviceArea });
  } catch (error) {
    next(error);
  }
}

export async function updateMyServiceAreaController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const serviceArea = await updateServiceArea(reqUser, req.params as unknown as ServiceAreaIdParam, req.body);
    res.json({ serviceArea });
  } catch (error) {
    next(error);
  }
}

export async function deleteMyServiceAreaController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    await deleteServiceArea(reqUser, req.params as unknown as ServiceAreaIdParam);
    res.json({ message: "Service area deleted" });
  } catch (error) {
    next(error);
  }
}

async function getPhysiotherapistIdFromUser(reqUser: { sub: string; role: string; clinicId: string | null }): Promise<string> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden("FORBIDDEN", "Only physiotherapists can manage their service areas");
  }

  const { prisma } = await import("@/db.js");
  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { userId: reqUser.sub },
    select: { id: true },
  });

  if (!physiotherapist) {
    throw ApiError.notFound("PHYSIOTHERAPIST_NOT_FOUND", "Physiotherapist profile not found");
  }

  return physiotherapist.id;
}