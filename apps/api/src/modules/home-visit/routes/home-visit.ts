import { Router } from "express";
import {
  getEligibleProvidersController,
  assignProviderController,
  getMyHomeVisitsController,
  getMyHomeVisitByIdController,
  getAssignedHomeVisitsController,
  acceptHomeVisitController,
  markOnTheWayController,
  markArrivedController,
  startSessionController,
  completeHomeVisitController,
  markNoShowController,
  cancelHomeVisitController,
} from "@/modules/home-visit/controllers/home-visit.js";
import { validate } from "@/common/middleware/validate.js";
import { authenticate } from "@/modules/auth/middleware/auth.js";
import { authorize } from "@/modules/auth/middleware/rbac.js";
import {
  findEligibleProvidersSchema,
  assignProviderSchema,
  homeVisitIdParamSchema,
  homeVisitActionSchema,
  cancelHomeVisitSchema,
  listHomeVisitsQuerySchema,
} from "@/modules/home-visit/schemas/home-visit.js";

const router = Router();

// All home-visit routes require authentication
router.use(authenticate);

// NOTE ON ROUTE ORDER:
// Static paths (/eligible-providers, /me, /assigned) are registered BEFORE the
// dynamic /:id route so they are not shadowed by the param route.

// ---------------------------------------------------------------------------
// Provider discovery
// ---------------------------------------------------------------------------
// Physiotherapists are intentionally excluded: discovery resolves eligible
// providers for a patient's visit address and is not a physiotherapist action.
router.get(
  "/eligible-providers",
  authorize("PATIENT", "CLINIC_ADMIN", "RECEPTIONIST", "PLATFORM_ADMIN"),
  validate(findEligibleProvidersSchema),
  getEligibleProvidersController
);

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------
// Service-level checks enforce owner / clinic-scope; route-level RBAC restricts
// the roles that may attempt assignment.
router.patch(
  "/:id/assign",
  authorize("PATIENT", "CLINIC_ADMIN", "RECEPTIONIST", "PLATFORM_ADMIN"),
  validate(assignProviderSchema),
  assignProviderController
);

// ---------------------------------------------------------------------------
// Patient read operations
// ---------------------------------------------------------------------------
router.get(
  "/me",
  authorize("PATIENT"),
  validate(listHomeVisitsQuerySchema),
  getMyHomeVisitsController
);

// ---------------------------------------------------------------------------
// Physiotherapist read operations
// ---------------------------------------------------------------------------
// Registered before the dynamic /:id route so it is not shadowed.
router.get(
  "/assigned",
  authorize("PHYSIOTHERAPIST"),
  validate(listHomeVisitsQuerySchema),
  getAssignedHomeVisitsController
);

// Dynamic /:id route must come AFTER all static GET paths (/me, /assigned).
router.get(
  "/:id",
  authorize("PATIENT"),
  validate(homeVisitIdParamSchema),
  getMyHomeVisitByIdController
);

// ---------------------------------------------------------------------------
// Physiotherapist lifecycle actions
// ---------------------------------------------------------------------------
router.patch(
  "/:id/accept",
  authorize("PHYSIOTHERAPIST"),
  validate(homeVisitActionSchema),
  acceptHomeVisitController
);
router.patch(
  "/:id/on-the-way",
  authorize("PHYSIOTHERAPIST"),
  validate(homeVisitActionSchema),
  markOnTheWayController
);
router.patch(
  "/:id/arrived",
  authorize("PHYSIOTHERAPIST"),
  validate(homeVisitActionSchema),
  markArrivedController
);
router.patch(
  "/:id/start",
  authorize("PHYSIOTHERAPIST"),
  validate(homeVisitActionSchema),
  startSessionController
);
router.patch(
  "/:id/complete",
  authorize("PHYSIOTHERAPIST"),
  validate(homeVisitActionSchema),
  completeHomeVisitController
);
router.patch(
  "/:id/no-show",
  authorize("PHYSIOTHERAPIST"),
  validate(homeVisitActionSchema),
  markNoShowController
);

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------
// Service-level checks enforce patient-ownership / assignment / clinic-scope.
router.patch(
  "/:id/cancel",
  authorize("PATIENT", "PHYSIOTHERAPIST", "CLINIC_ADMIN", "RECEPTIONIST", "PLATFORM_ADMIN"),
  validate(cancelHomeVisitSchema),
  cancelHomeVisitController
);

export default router;
