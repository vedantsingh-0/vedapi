import { z } from "zod";

export const emailAddress = z.string().trim().max(254).email().toLowerCase();
export const proofFields = {
  email: emailAddress,
  emailCode: z.string().regex(/^\d{6}$/),
};
export const passwordInput = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => Buffer.byteLength(value) <= 72);
