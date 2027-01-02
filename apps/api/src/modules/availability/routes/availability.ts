import holidays from "./holidays.js";
import { Router } from "express";
import {
  getMyAvailabilityController,
  createMyAvailabilityController,
  updateMyAvailabilityController,
  deleteMyAvailabilityController,
  getMyExceptionsController,
  createMyExceptionController,
  updateMyExceptionController,
  deleteMyExceptionController,
  checkAvailabilityController,
} from "../controllers/availability.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../auth/middleware/auth.js";
import { authorize } from "../../auth/middleware/rbac.js";
import {
  availabilitySlotIdParamSchema,
  createAvailabilitySlotSchema,
  updateAvailabilitySlotSchema,
  listAvailabilitySlotsQuerySchema,
  availabilityExceptionIdParamSchema,
  createAvailabilityExceptionSchema,
  updateAvailabilityExceptionSchema,
  listAvailabilityExceptionsQuerySchema,
  checkAvailabilitySchema,
} from "../schemas/availability.js";

const router = Router();

// All endpoints require authentication
router.use(authenticate);
router.use(holidays);

// Availability check - public endpoint (no role restriction, but requires auth for now)
router.get("/check", validate(checkAvailabilitySchema), checkAvailabilityController);

// Physiotherapist availability slots
router.get("/", authorize("PHYSIOTHERAPIST"), validate(listAvailabilitySlotsQuerySchema), getMyAvailabilityController);
router.post("/", authorize("PHYSIOTHERAPIST"), validate(createAvailabilitySlotSchema), createMyAvailabilityController);
router.patch("/:id", authorize("PHYSIOTHERAPIST"), validate(updateAvailabilitySlotSchema), updateMyAvailabilityController);
router.delete("/:id", authorize("PHYSIOTHERAPIST"), validate(availabilitySlotIdParamSchema), deleteMyAvailabilityController);

// Physiotherapist availability exceptions
router.get("/exceptions", authorize("PHYSIOTHERAPIST"), validate(listAvailabilityExceptionsQuerySchema), getMyExceptionsController);
router.post("/exceptions", authorize("PHYSIOTHERAPIST"), validate(createAvailabilityExceptionSchema), createMyExceptionController);
router.patch("/exceptions/:id", authorize("PHYSIOTHERAPIST"), validate(updateAvailabilityExceptionSchema), updateMyExceptionController);
router.delete("/exceptions/:id", authorize("PHYSIOTHERAPIST"), validate(availabilityExceptionIdParamSchema), deleteMyExceptionController);

export default router;