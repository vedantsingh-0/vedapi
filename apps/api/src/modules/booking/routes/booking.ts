import { patientHolidays } from "../../availability/services/holidays.js";
import rebook from "./rebook.js";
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
} from "../controllers/booking.js";
import { createSessionNoteController, getSessionNotesController } from "../controllers/session-notes.js";
import { validate } from "../../../common/middleware/validate.js";
import { authenticate } from "../../auth/middleware/auth.js";
import { authorize } from "../../auth/middleware/rbac.js";
import {
  createBookingSchema,
  cancelBookingSchema,
  rescheduleBookingSchema,
  acceptBookingSchema,
  declineBookingSchema,
  listBookingsQuerySchema,
  createSessionNoteSchema,
  listSessionNotesQuerySchema,
  bookingIdPathParamSchema,
} from "../schemas/booking.js";

const router = Router();

// All booking routes require authentication
router.use(authenticate);

// Patient booking routes
router.use(rebook);
router.get("/holidays", authorize("PATIENT"), async (req, res, next) => {
  try {
    const bookingIds = await patientHolidays(req.user!.sub);
    res.set("Cache-Control", "private, no-store").json({ bookingIds });
  } catch (e) {
    next(e);
  }
});
router.post("/", validate(createBookingSchema), createBookingController);
router.get("/me", validate(listBookingsQuerySchema), getMyBookingsController);
// Physiotherapist list routes MUST be registered before "/:id": otherwise
// Express matches "requests"/"assigned" as an :id param and cuid validation
// rejects the request with 400, making these endpoints unreachable.
router.get("/requests", authorize("PHYSIOTHERAPIST"), validate(listBookingsQuerySchema), getPhysiotherapistRequestsController);
router.get("/assigned", authorize("PHYSIOTHERAPIST"), validate(listBookingsQuerySchema), getPhysiotherapistAssignedBookingsController);
router.get("/:id", validate(bookingIdPathParamSchema), getBookingController);
router.patch("/:id/cancel", validate(cancelBookingSchema), cancelBookingController);
router.patch("/:id/reschedule", validate(rescheduleBookingSchema), rescheduleBookingController);

// Session notes routes
router.post(
  "/:id/session-notes",
  authorize("PHYSIOTHERAPIST", "CLINIC_ADMIN", "RECEPTIONIST"),
  validate(createSessionNoteSchema),
  createSessionNoteController
);
router.get(
  "/:id/session-notes",
  authorize("PHYSIOTHERAPIST", "CLINIC_ADMIN", "RECEPTIONIST", "PATIENT"),
  validate(listSessionNotesQuerySchema),
  getSessionNotesController
);

// Physiotherapist booking operations (list routes registered above "/:id")
router.patch("/:id/accept", authorize("PHYSIOTHERAPIST"), validate(acceptBookingSchema), acceptBookingController);
router.patch("/:id/decline", authorize("PHYSIOTHERAPIST"), validate(declineBookingSchema), declineBookingController);

export default router;