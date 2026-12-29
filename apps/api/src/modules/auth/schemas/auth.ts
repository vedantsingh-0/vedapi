import { z } from "zod";

export const registerSchema = z.object({
  body: z.object({
    name: z.string().min(2).max(100),
    email: z.string().email(),
    phone: z.string().min(10).max(15).optional(),
    password: z.string().min(8).max(100),
    role: z.enum(["PATIENT", "PHYSIOTHERAPIST", "RECEPTIONIST"]).default("PATIENT"),
    referralCode: z.string().trim().regex(/^[a-fA-F0-9]{12}$/).optional(),
    clinicId: z.string().cuid().optional(),
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }),
});

export const refreshSchema = z.object({
  body: z.object({
    refreshToken: z.string().min(1),
  }),
});

export const logoutSchema = z.object({
  body: z.object({
    refreshToken: z.string().min(1).optional(),
  }),
});

export type RegisterInput = z.infer<typeof registerSchema.shape.body>;
export type LoginInput = z.infer<typeof loginSchema.shape.body>;
export type RefreshInput = z.infer<typeof refreshSchema.shape.body>;
export type LogoutInput = z.infer<typeof logoutSchema.shape.body>;