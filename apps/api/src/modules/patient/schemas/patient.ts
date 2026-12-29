import { z } from "zod";

const referralFields = {
  referralCode: z.never().optional(),
  referredById: z.never().optional(),
  referredBy: z.never().optional(),
  referrals: z.never().optional(),
  introCalls: z.never().optional(),
};

export const createPatientSchema = z.object({
  body: z.object({
    ...referralFields,
    firstName: z.string().min(1).max(100),
    lastName: z.string().min(1).max(100),
    dateOfBirth: z.string().datetime().optional().nullable(),
    gender: z.enum(["MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY"]).optional().nullable(),
    phone: z.string().min(10).max(15).optional().nullable(),
    email: z.string().email().optional().nullable(),
    emergencyContactName: z.string().max(100).optional().nullable(),
    emergencyContactPhone: z.string().max(15).optional().nullable(),
    emergencyContactRelation: z.string().max(50).optional().nullable(),
    medicalHistory: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
    clinicId: z.string().cuid().optional().nullable(),
  }),
});

export const updatePatientSchema = z.object({
  body: z.object({
    ...referralFields,
    firstName: z.string().min(1).max(100).optional(),
    lastName: z.string().min(1).max(100).optional(),
    dateOfBirth: z.string().datetime().optional().nullable(),
    gender: z.enum(["MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY"]).optional().nullable(),
    phone: z.string().min(10).max(15).optional().nullable(),
    email: z.string().email().optional().nullable(),
    emergencyContactName: z.string().max(100).optional().nullable(),
    emergencyContactPhone: z.string().max(15).optional().nullable(),
    emergencyContactRelation: z.string().max(50).optional().nullable(),
    medicalHistory: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
    isActive: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const patientIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid(),
  }),
});

export const listPatientsQuerySchema = z.object({
  query: z.object({
    name: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
    isActive: z.coerce.boolean().optional(),
    clinicId: z.string().cuid().optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

const hasPinPair=(data: {latitude?: number|null; longitude?: number|null})=>
  (data.latitude===undefined && data.longitude===undefined) ||
  (data.latitude===null && data.longitude===null) ||
  (typeof data.latitude==="number" && typeof data.longitude==="number");

export const createPatientAddressSchema = z.object({
  body: z.object({
    label: z.string().min(1).max(50),
    addressLine1: z.string().min(1).max(200),
    addressLine2: z.string().max(200).optional().nullable(),
    locality: z.string().max(100).optional().nullable(),
    city: z.string().min(1).max(100),
    state: z.string().min(1).max(100),
    postalCode: z.string().min(1).max(20),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    isDefault: z.boolean().optional().default(false),
  }).strict().refine(hasPinPair,"Provide both coordinates or neither."),
  params: z.object({
    patientId: z.string().cuid(),
  }),
});

export const updatePatientAddressSchema = z.object({
  body: z.object({
    label: z.string().min(1).max(50).optional(),
    addressLine1: z.string().min(1).max(200).optional(),
    addressLine2: z.string().max(200).optional().nullable(),
    locality: z.string().max(100).optional().nullable(),
    city: z.string().min(1).max(100).optional(),
    state: z.string().min(1).max(100).optional(),
    postalCode: z.string().min(1).max(20).optional(),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    isDefault: z.boolean().optional(),
  }).strict().refine(hasPinPair,"Provide both coordinates or neither."),
  params: z.object({
    patientId: z.string().cuid(),
    addressId: z.string().cuid(),
  }),
});

export const patientAddressParamSchema = z.object({
  params: z.object({
    patientId: z.string().cuid(),
    addressId: z.string().cuid(),
  }),
});

export type CreatePatientInput = z.infer<typeof createPatientSchema.shape.body>;
export type UpdatePatientInput = z.infer<typeof updatePatientSchema.shape.body>;
export type ListPatientsQuery = z.infer<typeof listPatientsQuerySchema.shape.query>;
export type CreatePatientAddressInput = z.infer<typeof createPatientAddressSchema.shape.body>;
export type UpdatePatientAddressInput = z.infer<typeof updatePatientAddressSchema.shape.body>;