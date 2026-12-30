import { documentsSchema } from "../../physiotherapist/documents.js";
import { contactFields, hasContact, passwordInput } from "./contact.js";
import { z } from "zod";

export const registerSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2).max(100),
      ...contactFields,
      emailCode: z
        .string()
        .regex(/^\d{6}$/)
        .optional(),
      phoneCode: z
        .string()
        .regex(/^\d{6}$/)
        .optional(),
      password: z
        .string()
        .min(8)
        .max(100)
        .refine((value) => Buffer.byteLength(value) <= 72),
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
    .refine((body) => (body.phone ? !body.emailCode : !body.phoneCode))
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

export const loginSchema = z.object({
  body: z
    .object({
      ...contactFields,
      password: passwordInput,
      expectedRole: z.enum(["PATIENT", "PHYSIOTHERAPIST"]).optional(),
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
export type RefreshInput = z.infer<typeof refreshSchema.shape.body>;
export type LogoutInput = z.infer<typeof logoutSchema.shape.body>;
