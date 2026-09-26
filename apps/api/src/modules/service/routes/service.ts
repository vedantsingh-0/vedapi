import { Router } from "express";
import {
  listServicesController,
  getServiceController,
  createServiceController,
  updateServiceController,
  deleteServiceController,
  getMyServicesController,
  addMyServiceController,
  updateMyServiceController,
  removeMyServiceController,
} from "@/modules/service/controllers/service.js";
import { validate } from "@/common/middleware/validate.js";
import { authenticate } from "@/modules/auth/middleware/auth.js";
import { authorize } from "@/modules/auth/middleware/rbac.js";
import {
  serviceIdParamSchema,
  createServiceSchema,
  updateServiceSchema,
  listServicesQuerySchema,
  addPhysiotherapistServiceSchema,
  updatePhysiotherapistServiceSchema,
  removePhysiotherapistServiceSchema,
} from "@/modules/service/schemas/service.js";

const router = Router();

// Public catalog endpoints (no auth required for reading active services)
router.get("/", validate(listServicesQuerySchema), listServicesController);
router.get("/:id", validate(serviceIdParamSchema), getServiceController);

// Platform admin catalog management
router.post("/", authenticate, authorize("PLATFORM_ADMIN"), validate(createServiceSchema), createServiceController);
router.patch("/:id", authenticate, authorize("PLATFORM_ADMIN"), validate(updateServiceSchema), updateServiceController);
router.delete("/:id", authenticate, authorize("PLATFORM_ADMIN"), validate(serviceIdParamSchema), deleteServiceController);

// Physiotherapist self-service endpoints
router.get("/me/services", authenticate, authorize("PHYSIOTHERAPIST"), getMyServicesController);
router.post("/me/services", authenticate, authorize("PHYSIOTHERAPIST"), validate(addPhysiotherapistServiceSchema), addMyServiceController);
router.patch("/me/services/:serviceId", authenticate, authorize("PHYSIOTHERAPIST"), validate(updatePhysiotherapistServiceSchema), updateMyServiceController);
router.delete("/me/services/:serviceId", authenticate, authorize("PHYSIOTHERAPIST"), validate(removePhysiotherapistServiceSchema), removeMyServiceController);

export default router;