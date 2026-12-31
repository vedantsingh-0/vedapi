import { documentsSchema } from "../../physiotherapist/documents.js";
import {
  emailAddress,
  contactFields,
  hasContact,
  mobile,
  passwordInput,
} from "./contact.js";
import { z } from "zod";

const newPassword = passwordInput.refine((value) => value.length >= 8);
const proofFields = {
  ...contactFields,
  emailCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  firebaseIdToken: z.string().min(1).max(8192).optional(),
};
export const resetSchema = z.object({
  body: z
    .object({ ...proofFields, password: newPassword })
    .strict()
    .refine(hasContact)
    .refine((body) =>
      body.phone
        ? !!body.firebaseIdToken && !body.emailCode
        : !!body.emailCode && !body.firebaseIdToken,
    ),
});
export type ResetInput = z.infer<typeof resetSchema.shape.body>;

export const registerSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2).max(100),
      ...proofFields,
      password: newPassword,
      role: z.enum(["PATIENT", "PHYSIOTHERAPIST"]).default("PATIENT"),
      referralCode: z
        .string()
        .trim()
        .regex(/^[a-fA-F0-9]{12}$/)
        .optional(),
      clinicId: z.string().cuid().optional(),
      professional: z
        .object({
          documents: documentsSchema,
          qualification: z.string().trim().min(2).max(200),
          institution: z.string().trim().min(2).max(200),
          licenseNumber: z.string().trim().min(3).max(100).optional(),
          rollNumber: z.string().trim().min(2).max(80).optional(),
          graduationYear: z
            .number()
            .int()
            .min(1950)
            .max(new Date().getFullYear())
            .optional(),
        })
        .strict()
        .refine(
          (p) =>
            p.licenseNumber
              ? !!p.documents.registration && !p.rollNumber
              : !p.documents.registration &&
                !!p.rollNumber &&
                (!!p.documents.qualification || !!p.graduationYear),
          {
            message:
              "Supply a registration number and certificate, or a university roll number with a passing year or final result.",
          },
        )
        .optional(),
    })
    .strict()
    .refine(hasContact, {
      message: "Choose either a mobile number or an email address.",
    })
    .refine((body) => (body.phone ? !body.emailCode : !body.firebaseIdToken))
    .refine(
      (body) =>
        body.role === "PHYSIOTHERAPIST"
          ? !!body.professional && !body.clinicId
          : !body.professional,
      {
        path: ["professional"],
        message: "Enter your professional details without selecting a clinic.",
      },
    ),
});

const portalRole = z.enum(["PATIENT", "PHYSIOTHERAPIST"]);
export const emailLoginSchema = z.object({
  body: z
    .object({
      email: emailAddress,
      emailCode: z.string().regex(/^\d{6}$/),
      expectedRole: portalRole,
    })
    .strict(),
});
export type EmailLoginInput = z.infer<typeof emailLoginSchema.shape.body>;

export const phoneLoginSchema = z.object({
  body: z
    .object({
      phone: mobile,
      firebaseIdToken: z.string().min(1).max(8192),
      expectedRole: portalRole,
    })
    .strict(),
});

export const loginSchema = z.object({
  body: z
    .object({
      ...contactFields,
      password: passwordInput,
      expectedRole: portalRole.optional(),
    })
    .strict()
    .refine(hasContact),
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
export type PhoneLoginInput = z.infer<typeof phoneLoginSchema.shape.body>;
export type RefreshInput = z.infer<typeof refreshSchema.shape.body>;
export type LogoutInput = z.infer<typeof logoutSchema.shape.body>;
