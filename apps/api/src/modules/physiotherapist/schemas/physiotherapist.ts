import { z } from "zod";

export const updatePhysiotherapistProfileSchema = z.object({
  body: z.object({
    displayName: z.string().min(2).max(100).optional(),
    bio: z.string().max(2000).optional().nullable(),
    qualification: z.string().max(200).optional().nullable(),
    institution: z.string().max(200).optional().nullable(),
    graduationYear: z
      .number()
      .int()
      .min(1950)
      .max(new Date().getFullYear())
      .optional()
      .nullable(),
    yearsOfExperience: z.number().int().min(0).max(80).optional(),
    specialization: z.string().max(200).optional().nullable(),
    licenseNumber: z.string().max(100).optional().nullable(),
    consultationDescription: z.string().max(3000).optional().nullable(),
    avatarUrl: z.string().url().max(500).optional().nullable(),
  }),
});

export const submitForVerificationSchema = z.object({
  body: z.object({
    // Empty body - just submits current profile for verification
  }),
});

export const physiotherapistIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const adminReviewVerificationSchema = z.object({
  body: z.object({
    verificationStatus: z.enum(["VERIFIED", "REJECTED"]),
    verificationNotes: z.string().max(2000).optional().nullable(),
    documentsChecked: z.boolean().optional(),
    reviewedAt: z.string().datetime().optional(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listPhysiotherapistsQuerySchema = z.object({
  query: z.object({
    name: z.string().max(100).optional(),
    applicant: z.string().cuid().optional(),
    clinicId: z.string().cuid().optional(),
    verificationStatus: z.enum(["PENDING", "VERIFIED", "REJECTED"]).optional(),
    isActive: z.coerce.boolean().optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

export type UpdatePhysiotherapistProfileInput = z.infer<
  typeof updatePhysiotherapistProfileSchema.shape.body
>;
export type SubmitForVerificationInput = z.infer<
  typeof submitForVerificationSchema.shape.body
>;
export type AdminReviewVerificationInput = z.infer<
  typeof adminReviewVerificationSchema.shape.body
>;
export type ListPhysiotherapistsQuery = z.infer<
  typeof listPhysiotherapistsQuerySchema.shape.query
>;
