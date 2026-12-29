import type { Request, Response, NextFunction } from "express";
import {
  listServices,
  getService,
  createService,
  updateService,
  getMyServices,
  addMyService,
  updateMyService,
  removeMyService,
} from "../services/service.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { getCurrentUserId, getCurrentUserRole, getCurrentUserClinicId } from "../../auth/middleware/rbac.js";
import type { RemovePhysiotherapistServiceParam } from "../schemas/service.js";
import { listServicesQuerySchema } from "../schemas/service.js";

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
export async function listServicesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listServices(listServicesQuerySchema.shape.query.parse(req.query));
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function getServiceController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const service = await getService(req.params.id);
    res.json({ service });
  } catch (error) {
    next(error);
  }
}

// Platform admin catalog management
export async function createServiceController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const service = await createService(req.body);
    res.status(201).json({ service });
  } catch (error) {
    next(error);
  }
}

export async function updateServiceController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const service = await updateService(req.params.id, req.body);
    res.json({ service });
  } catch (error) {
    next(error);
  }
}

export async function deleteServiceController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Platform admin can delete service from catalog
    const { prisma } = await import("../../../db.js");
    const service = await prisma.service.findUnique({ where: { id: req.params.id } });
    if (!service) {
      throw ApiError.notFound("SERVICE_NOT_FOUND", "Service not found");
    }
    const count = await prisma.physiotherapistService.count({ where: { serviceId: req.params.id } });
    if (count > 0) {
      throw ApiError.badRequest("SERVICE_IN_USE", "Cannot delete service that is assigned to physiotherapists");
    }
    await prisma.service.delete({ where: { id: req.params.id } });
    res.json({ message: "Service deleted" });
  } catch (error) {
    next(error);
  }
}

// Physiotherapist self-service endpoints
export async function getMyServicesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const services = await getMyServices(reqUser);
    res.json({ services });
  } catch (error) {
    next(error);
  }
}

export async function addMyServiceController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const service = await addMyService(reqUser, req.body);
    res.status(201).json({ service });
  } catch (error) {
    next(error);
  }
}

export async function updateMyServiceController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    const service = await updateMyService(reqUser, req.params as unknown as RemovePhysiotherapistServiceParam, req.body);
    res.json({ service });
  } catch (error) {
    next(error);
  }
}

export async function removeMyServiceController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reqUser = getReqUser(req);
    await removeMyService(reqUser, req.params as unknown as RemovePhysiotherapistServiceParam);
    res.json({ message: "Service removed" });
  } catch (error) {
    next(error);
  }
}