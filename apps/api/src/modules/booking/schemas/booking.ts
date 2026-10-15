import { z } from "zod";

export const bookingIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const createBookingSchema = z.object({
  body: z.object({
    physiotherapistId: z.string().cuid(),
    serviceId: z.string().cuid(),
    visitType: z.enum(["HOME_VISIT", "CLINIC_VISIT"]),
    date: z.string().datetime(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    durationMinutes: z.coerce.number().int().positive().max(480),
    patientAddressId: z.string().cuid().optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  }),
});

export const cancelBookingSchema = z.object({
  body: z.object({
    reason: z.string().max(500).optional().nullable(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const rescheduleBookingSchema = z.object({
  body: z.object({
    date: z.string().datetime(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    durationMinutes: z.coerce.number().int().positive().max(480).optional(),
    reason: z.string().max(500).optional().nullable(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const acceptBookingSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const declineBookingSchema = z.object({
  body: z.object({
    reason: z.string().max(500).optional().nullable(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listBookingsQuerySchema = z.object({
  query: z.object({
    status: z.enum(["REQUESTED", "ACCEPTED", "CONFIRMED", "DECLINED", "CANCELLED", "RESCHEDULED", "NO_SHOW", "COMPLETED", "EXPIRED"]).optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export const bookingIdPathParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const createSessionNoteSchema = z.object({
  body: z.object({
    subjective: z.string().min(1).max(5000),
    objective: z.string().min(1).max(5000),
    assessment: z.string().min(1).max(5000),
    plan: z.string().min(1).max(5000),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listSessionNotesQuerySchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export type BookingIdParam = z.infer<typeof bookingIdParamSchema.shape.params>;
export type CreateBookingInput = z.infer<typeof createBookingSchema.shape.body>;
export type CancelBookingInput = z.infer<typeof cancelBookingSchema.shape.body>;
export type RescheduleBookingInput = z.infer<typeof rescheduleBookingSchema.shape.body>;
export type AcceptBookingInput = z.infer<typeof acceptBookingSchema.shape.params>;
export type DeclineBookingInput = z.infer<typeof declineBookingSchema.shape.body>;
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema.shape.query>;
export type BookingIdPathParam = z.infer<typeof bookingIdPathParamSchema.shape.params>;
export type CreateSessionNoteInput = z.infer<typeof createSessionNoteSchema.shape.body>;
export type ListSessionNotesQuery = z.infer<typeof listSessionNotesQuerySchema.shape.query>;