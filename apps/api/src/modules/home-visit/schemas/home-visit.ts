import { z } from "zod";

export const homeVisitIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const findEligibleProvidersSchema = z.object({
  query: z.object({
    serviceId: z.string().cuid(),
    patientAddressId: z.string().cuid(),
    scheduledStart: z.string().datetime(),
    includeTimes: z.enum(["true", "false"]).optional(),
    durationMinutes: z.coerce.number().int().positive().max(480),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(50).default(20),
  }),
});

export const assignProviderSchema = z.object({
  body: z.object({
    physiotherapistId: z.string().cuid(),
    assignmentNotes: z.string().max(1000).optional().nullable(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const homeVisitActionSchema = z.object({
  body: z.object({
    note: z.string().max(1000).optional().nullable(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const noShowSchema = homeVisitIdParamSchema.extend({
  body: z.object({ confirmNoShow: z.literal(true) }),
});

export const cancelHomeVisitSchema = z.object({
  body: z.object({
    reason: z.string().max(500).optional().nullable(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listHomeVisitsQuerySchema = z.object({
  query: z.object({
    status: z
      .enum([
        "REQUESTED",
        "ASSIGNED",
        "ACCEPTED",
        "ON_THE_WAY",
        "ARRIVED",
        "IN_SESSION",
        "COMPLETED",
        "CANCELLED",
        "NO_SHOW",
      ])
      .optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export type HomeVisitIdParam = z.infer<
  typeof homeVisitIdParamSchema.shape.params
>;
export type FindEligibleProvidersQuery = z.infer<
  typeof findEligibleProvidersSchema.shape.query
>;
export type AssignProviderInput = z.infer<
  typeof assignProviderSchema.shape.body
>;
export type HomeVisitActionInput = z.infer<
  typeof homeVisitActionSchema.shape.body
>;
export type CancelHomeVisitInput = z.infer<
  typeof cancelHomeVisitSchema.shape.body
>;
export type ListHomeVisitsQuery = z.infer<
  typeof listHomeVisitsQuerySchema.shape.query
>;
