import { z } from "zod";

export const specialtyIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const createSpecialtySchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    slug: z.string().min(2).max(100).regex(/^[a-z0-9-]+$/),
    description: z.string().max(2000).optional().nullable(),
    isActive: z.boolean().optional().default(true),
  }),
});

export const updateSpecialtySchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100).optional(),
    slug: z.string().min(2).max(100).regex(/^[a-z0-9-]+$/).optional(),
    description: z.string().max(2000).optional().nullable(),
    isActive: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listSpecialtiesQuerySchema = z.object({
  query: z.object({
    isActive: z.coerce.boolean().optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export const addPhysiotherapistSpecialtySchema = z.object({
  body: z.object({
    specialtyId: z.string().cuid(),
  }),
});

export const removePhysiotherapistSpecialtySchema = z.object({
  params: z.object({
    id: z.string().cuid(),
    specialtyId: z.string().cuid(),
  }),
});

export type SpecialtyIdParam = z.infer<typeof specialtyIdParamSchema.shape.params>;
export type CreateSpecialtyInput = z.infer<typeof createSpecialtySchema.shape.body>;
export type UpdateSpecialtyInput = z.infer<typeof updateSpecialtySchema.shape.body>;
export type ListSpecialtiesQuery = z.infer<typeof listSpecialtiesQuerySchema.shape.query>;
export type AddPhysiotherapistSpecialtyInput = z.infer<typeof addPhysiotherapistSpecialtySchema.shape.body>;
export type RemovePhysiotherapistSpecialtyParam = z.infer<typeof removePhysiotherapistSpecialtySchema.shape.params>;