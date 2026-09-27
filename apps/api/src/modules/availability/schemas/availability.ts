import { z } from "zod";

export const availabilitySlotIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const createAvailabilitySlotSchema = z.object({
  body: z.object({
    dayOfWeek: z.enum(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    isActive: z.boolean().optional().default(true),
  }),
});

export const updateAvailabilitySlotSchema = z.object({
  body: z.object({
    dayOfWeek: z.enum(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]).optional(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
    endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
    isActive: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listAvailabilitySlotsQuerySchema = z.object({
  query: z.object({
    dayOfWeek: z.enum(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]).optional(),
    isActive: z.coerce.boolean().optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export const availabilityExceptionIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const createAvailabilityExceptionSchema = z.object({
  body: z.object({
    date: z.string().datetime(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().nullable(),
    endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().nullable(),
    type: z.enum(["LEAVE", "HOLIDAY", "BLOCKED", "UNAVAILABLE"]),
    reason: z.string().max(500).optional().nullable(),
    isActive: z.boolean().optional().default(true),
  }),
});

export const updateAvailabilityExceptionSchema = z.object({
  body: z.object({
    date: z.string().datetime().optional(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().nullable(),
    endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().nullable(),
    type: z.enum(["LEAVE", "HOLIDAY", "BLOCKED", "UNAVAILABLE"]).optional(),
    reason: z.string().max(500).optional().nullable(),
    isActive: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listAvailabilityExceptionsQuerySchema = z.object({
  query: z.object({
    dateFrom: z.string().datetime().optional(),
    dateTo: z.string().datetime().optional(),
    type: z.enum(["LEAVE", "HOLIDAY", "BLOCKED", "UNAVAILABLE"]).optional(),
    isActive: z.coerce.boolean().optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export const checkAvailabilitySchema = z.object({
  query: z.object({
    date: z.string().datetime(),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    durationMinutes: z.coerce.number().int().positive().max(480),
  }),
});

export type AvailabilitySlotIdParam = z.infer<typeof availabilitySlotIdParamSchema.shape.params>;
export type CreateAvailabilitySlotInput = z.infer<typeof createAvailabilitySlotSchema.shape.body>;
export type UpdateAvailabilitySlotInput = z.infer<typeof updateAvailabilitySlotSchema.shape.body>;
export type ListAvailabilitySlotsQuery = z.infer<typeof listAvailabilitySlotsQuerySchema.shape.query>;
export type AvailabilityExceptionIdParam = z.infer<typeof availabilityExceptionIdParamSchema.shape.params>;
export type CreateAvailabilityExceptionInput = z.infer<typeof createAvailabilityExceptionSchema.shape.body>;
export type UpdateAvailabilityExceptionInput = z.infer<typeof updateAvailabilityExceptionSchema.shape.body>;
export type ListAvailabilityExceptionsQuery = z.infer<typeof listAvailabilityExceptionsQuerySchema.shape.query>;
export type CheckAvailabilityQuery = z.infer<typeof checkAvailabilitySchema.shape.query>;