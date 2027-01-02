import { reviewDocuments, readAcademicRoll } from "../documents.js";
import { approveAcademicRecord, academicReviewSchema } from "../academic.js";
import { Router } from "express";
import {
  getMyProfileController,
  updateMyProfileController,
  submitForVerificationController,
  getPhysiotherapistController,
  adminReviewVerificationController,
  listPhysiotherapistsController,
} from "../controllers/physiotherapist.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../auth/middleware/auth.js";
import { authorize } from "../../auth/middleware/rbac.js";
import {
  updatePhysiotherapistProfileSchema,
  submitForVerificationSchema,
  physiotherapistIdParamSchema,
  adminReviewVerificationSchema,
  listPhysiotherapistsQuerySchema,
} from "../schemas/physiotherapist.js";

const router = Router();

// All physiotherapist routes require authentication
router.use(authenticate);

// Physiotherapist self-service endpoints
router.get("/me", authorize("PHYSIOTHERAPIST"), getMyProfileController);
router.patch(
  "/me",
  authorize("PHYSIOTHERAPIST"),
  validate(updatePhysiotherapistProfileSchema),
  updateMyProfileController,
);
router.post(
  "/me/submit-verification",
  authorize("PHYSIOTHERAPIST"),
  validate(submitForVerificationSchema),
  submitForVerificationController,
);

// Admin endpoints for clinic physiotherapists
router.get(
  "/",
  authorize("CLINIC_ADMIN", "PLATFORM_ADMIN"),
  validate(listPhysiotherapistsQuerySchema),
  listPhysiotherapistsController,
);
router.get(
  "/:id",
  authorize(
    "CLINIC_ADMIN",
    "PHYSIOTHERAPIST",
    "RECEPTIONIST",
    "PLATFORM_ADMIN",
  ),
  validate(physiotherapistIdParamSchema),
  getPhysiotherapistController,
);
router.get(
  "/:id/documents",
  authorize("PLATFORM_ADMIN"),
  validate(physiotherapistIdParamSchema),
  (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    void reviewDocuments(req.params.id)
      .then(async (documents) => {
        const rollNumber =
          documents.find((doc) => doc.rollNumber)?.rollNumber ??
          (await readAcademicRoll(req.params.id));
        res.json({ documents, rollNumber });
      })
      .catch(next);
  },
);
router.post(
  "/:id/academic-review",
  authorize("PLATFORM_ADMIN"),
  validate(academicReviewSchema),
  (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const input = academicReviewSchema.shape.body.parse(req.body);
    void approveAcademicRecord(req.params.id, req.user!.sub, input)
      .then((review) => res.status(201).json({ review }))
      .catch(next);
  },
);
router.patch(
  "/:id/verification",
  authorize("PLATFORM_ADMIN"),
  validate(adminReviewVerificationSchema),
  adminReviewVerificationController,
);

export default router;
