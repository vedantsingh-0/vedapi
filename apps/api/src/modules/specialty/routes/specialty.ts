import { Router } from "express";
import {
  listSpecialtiesController,
  getSpecialtyController,
  createSpecialtyController,
  updateSpecialtyController,
  deleteSpecialtyController,
  getMySpecialtiesController,
  addMySpecialtyController,
  removeMySpecialtyController,
} from "@/modules/specialty/controllers/specialty.js";
import { validate } from "@/common/middleware/validate.js";
import { authenticate } from "@/modules/auth/middleware/auth.js";
import { authorize } from "@/modules/auth/middleware/rbac.js";
import {
  specialtyIdParamSchema,
  createSpecialtySchema,
  updateSpecialtySchema,
  listSpecialtiesQuerySchema,
  addPhysiotherapistSpecialtySchema,
  removePhysiotherapistSpecialtySchema,
} from "@/modules/specialty/schemas/specialty.js";

const router = Router();

// Public catalog endpoints (no auth required for reading active specialties)
router.get("/", validate(listSpecialtiesQuerySchema), listSpecialtiesController);
router.get("/:id", validate(specialtyIdParamSchema), getSpecialtyController);

// Platform admin catalog management
router.post("/", authenticate, authorize("PLATFORM_ADMIN"), validate(createSpecialtySchema), createSpecialtyController);
router.patch("/:id", authenticate, authorize("PLATFORM_ADMIN"), validate(updateSpecialtySchema), updateSpecialtyController);
router.delete("/:id", authenticate, authorize("PLATFORM_ADMIN"), validate(specialtyIdParamSchema), deleteSpecialtyController);

// Physiotherapist self-service endpoints
router.get("/me/specialties", authenticate, authorize("PHYSIOTHERAPIST"), getMySpecialtiesController);
router.post("/me/specialties", authenticate, authorize("PHYSIOTHERAPIST"), validate(addPhysiotherapistSpecialtySchema), addMySpecialtyController);
router.delete("/me/specialties/:specialtyId", authenticate, authorize("PHYSIOTHERAPIST"), validate(removePhysiotherapistSpecialtySchema), removeMySpecialtyController);

export default router;