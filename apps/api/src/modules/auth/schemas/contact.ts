import { z } from "zod";

export const emailAddress = z.string().trim().max(254).email().toLowerCase();
export const mobile = z
  .string()
  .trim()
  .max(24)
  .transform((value) => value.replace(/[ -]/g, ""))
  .pipe(z.string().regex(/^(?:\+?91|0)?[6-9]\d{9}$/))
  .transform((value) => "+91" + value.slice(-10));
export const contactFields = {
  email: emailAddress.optional(),
  phone: mobile.optional(),
};
export const hasContact = (value: { email?: string; phone?: string }) =>
  Boolean(value.email) !== Boolean(value.phone);
export const passwordInput = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => Buffer.byteLength(value) <= 72);
