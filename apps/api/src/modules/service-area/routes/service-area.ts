import { Router } from "express";
import {
  getMyServiceAreasController,
  createMyServiceAreaController,
  getServiceAreaController,
  updateMyServiceAreaController,
  deleteMyServiceAreaController,
} from "@/modules/service-area/controllers/service-area.js";
import { validate } from "@/common/middleware/validate.js";
import { authenticate } from "@/modules/auth/middleware/auth.js";
import { authorize } from "@/modules/auth/middleware/rbac.js";
import {
  serviceAreaIdParamSchema,
  createServiceAreaSchema,
  updateServiceAreaSchema,
  listServiceAreasQuerySchema,
} from "@/modules/service-area/schemas/service-area.js";

const router = Router();

// All service area endpoints require authentication and PHYSIOTHERAPIST role
router.use(authenticate);
router.use(authorize("PHYSIOTHERAPIST"));

router.get("/", validate(listServiceAreasQuerySchema), getMyServiceAreasController);
router.post("/", validate(createServiceAreaSchema), createMyServiceAreaController);
router.get("/:id", validate(serviceAreaIdParamSchema), getServiceAreaController);
router.patch("/:id", validate(updateServiceAreaSchema), updateMyServiceAreaController);
router.delete("/:id", validate(serviceAreaIdParamSchema), deleteMyServiceAreaController);

export default router;