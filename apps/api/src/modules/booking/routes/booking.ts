import { Router } from "express";
import {
  createBookingController,
  getMyBookingsController,
  getBookingController,
  cancelBookingController,
  rescheduleBookingController,
  getPhysiotherapistRequestsController,
  getPhysiotherapistAssignedBookingsController,
  acceptBookingController,
  declineBookingController,
} from "@/modules/booking/controllers/booking.js";
import { validate } from "@/common/middleware/validate.js";
import { authenticate } from "@/modules/auth/middleware/auth.js";
import { authorize } from "@/modules/auth/middleware/rbac.js";
import {
  createBookingSchema,
  cancelBookingSchema,
  rescheduleBookingSchema,
  acceptBookingSchema,
  declineBookingSchema,
  listBookingsQuerySchema,
  bookingIdPathParamSchema,
} from "@/modules/booking/schemas/booking.js";

const router = Router();

// All booking routes require authentication
router.use(authenticate);

// Patient booking routes
router.post("/", validate(createBookingSchema), createBookingController);
router.get("/me", validate(listBookingsQuerySchema), getMyBookingsController);
router.get("/:id", validate(bookingIdPathParamSchema), getBookingController);
router.patch("/:id/cancel", validate(cancelBookingSchema), cancelBookingController);
router.patch("/:id/reschedule", validate(rescheduleBookingSchema), rescheduleBookingController);

// Physiotherapist booking routes
router.get("/requests", authorize("PHYSIOTHERAPIST"), validate(listBookingsQuerySchema), getPhysiotherapistRequestsController);
router.get("/assigned", authorize("PHYSIOTHERAPIST"), validate(listBookingsQuerySchema), getPhysiotherapistAssignedBookingsController);
router.patch("/:id/accept", authorize("PHYSIOTHERAPIST"), validate(acceptBookingSchema), acceptBookingController);
router.patch("/:id/decline", authorize("PHYSIOTHERAPIST"), validate(declineBookingSchema), declineBookingController);

export default router;