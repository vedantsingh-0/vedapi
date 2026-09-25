import { Router } from "express";
import {
  getMyProfileController,
  updateMyProfileController,
  submitForVerificationController,
  getPhysiotherapistController,
  adminReviewVerificationController,
  listPhysiotherapistsController,
} from "@/modules/physiotherapist/controllers/physiotherapist.js";
import { validate } from "@/common/middleware/validate.js";
import { authenticate } from "@/modules/auth/middleware/auth.js";
import { authorize } from "@/modules/auth/middleware/rbac.js";
import {
  updatePhysiotherapistProfileSchema,
  submitForVerificationSchema,
  physiotherapistIdParamSchema,
  adminReviewVerificationSchema,
  listPhysiotherapistsQuerySchema,
} from "@/modules/physiotherapist/schemas/physiotherapist.js";

const router = Router();

// All physiotherapist routes require authentication
router.use(authenticate);

// Physiotherapist self-service endpoints
router.get("/me", authorize("PHYSIOTHERAPIST"), getMyProfileController);
router.patch("/me", authorize("PHYSIOTHERAPIST"), validate(updatePhysiotherapistProfileSchema), updateMyProfileController);
router.post("/me/submit-verification", authorize("PHYSIOTHERAPIST"), validate(submitForVerificationSchema), submitForVerificationController);

// Admin endpoints for clinic physiotherapists
router.get("/", authorize("CLINIC_ADMIN", "PLATFORM_ADMIN"), validate(listPhysiotherapistsQuerySchema), listPhysiotherapistsController);
router.get("/:id", authorize("CLINIC_ADMIN", "PHYSIOTHERAPIST", "RECEPTIONIST", "PLATFORM_ADMIN"), validate(physiotherapistIdParamSchema), getPhysiotherapistController);
router.patch("/:id/verification", authorize("CLINIC_ADMIN", "PLATFORM_ADMIN"), validate(adminReviewVerificationSchema), adminReviewVerificationController);

export default router;