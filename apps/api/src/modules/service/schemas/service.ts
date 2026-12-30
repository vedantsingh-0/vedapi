import { z } from "zod";

export const serviceIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const createServiceSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    slug: z
      .string()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9-]+$/),
    description: z.string().max(2000).optional().nullable(),
    visitType: z.enum(["HOME_VISIT", "CLINIC_VISIT"]),
    isActive: z.boolean().optional().default(true),
  }),
});

export const updateServiceSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100).optional(),
    slug: z
      .string()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9-]+$/)
      .optional(),
    description: z.string().max(2000).optional().nullable(),
    visitType: z.enum(["HOME_VISIT", "CLINIC_VISIT"]).optional(),
    isActive: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listServicesQuerySchema = z.object({
  query: z.object({
    visitType: z.enum(["HOME_VISIT", "CLINIC_VISIT"]).optional(),
    isActive: z.coerce.boolean().optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export const addPhysiotherapistServiceSchema = z.object({
  body: z.object({
    serviceId: z.string().cuid(),
  }),
});

export const updatePhysiotherapistServiceSchema = z.object({
  body: z.object({
    isActive: z.boolean(),
  }),
  params: z.object({
    serviceId: z.string().cuid(),
  }),
});

export const removePhysiotherapistServiceSchema = z.object({
  params: z.object({
    serviceId: z.string().cuid(),
  }),
});

export type ServiceIdParam = z.infer<typeof serviceIdParamSchema.shape.params>;
export type CreateServiceInput = z.infer<typeof createServiceSchema.shape.body>;
export type UpdateServiceInput = z.infer<typeof updateServiceSchema.shape.body>;
export type ListServicesQuery = z.infer<
  typeof listServicesQuerySchema.shape.query
>;
export type AddPhysiotherapistServiceInput = z.infer<
  typeof addPhysiotherapistServiceSchema.shape.body
>;
export type UpdatePhysiotherapistServiceInput = z.infer<
  typeof updatePhysiotherapistServiceSchema.shape.body
>;
export type RemovePhysiotherapistServiceParam = z.infer<
  typeof removePhysiotherapistServiceSchema.shape.params
>;
