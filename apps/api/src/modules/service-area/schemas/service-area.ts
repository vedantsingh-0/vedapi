import { z } from "zod";

export const serviceAreaIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const createServiceAreaSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    city: z.string().min(2).max(100),
    state: z.string().min(2).max(100),
    postalCode: z.string().max(20).optional().nullable(),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    radiusKm: z.number().positive().max(100).optional().default(10),
    isActive: z.boolean().optional().default(true),
  }),
});

export const updateServiceAreaSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100).optional(),
    city: z.string().min(2).max(100).optional(),
    state: z.string().min(2).max(100).optional(),
    postalCode: z.string().max(20).optional().nullable(),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    radiusKm: z.number().positive().max(100).optional(),
    isActive: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listServiceAreasQuerySchema = z.object({
  query: z.object({
    city: z.string().optional(),
    state: z.string().optional(),
    isActive: z.coerce.boolean().optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export type ServiceAreaIdParam = z.infer<typeof serviceAreaIdParamSchema.shape.params>;
export type CreateServiceAreaInput = z.infer<typeof createServiceAreaSchema.shape.body>;
export type UpdateServiceAreaInput = z.infer<typeof updateServiceAreaSchema.shape.body>;
export type ListServiceAreasQuery = z.infer<typeof listServiceAreasQuerySchema.shape.query>;