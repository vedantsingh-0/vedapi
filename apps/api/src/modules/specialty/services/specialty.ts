import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import {
  CreateSpecialtyInput,
  UpdateSpecialtyInput,
  ListSpecialtiesQuery,
  AddPhysiotherapistSpecialtyInput,
  RemovePhysiotherapistSpecialtyParam,
} from "../schemas/specialty.js";

export interface SpecialtyOutput {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PhysiotherapistSpecialtyOutput {
  id: string;
  physiotherapistId: string;
  specialtyId: string;
  specialty: SpecialtyOutput;
  createdAt: Date;
}

async function getSpecialtyById(id: string): Promise<SpecialtyOutput | null> {
  const specialty = await prisma.specialty.findUnique({
    where: { id },
  });
  return specialty;
}

async function getSpecialtyBySlug(slug: string): Promise<SpecialtyOutput | null> {
  const specialty = await prisma.specialty.findUnique({
    where: { slug },
  });
  return specialty;
}

export async function listSpecialties(query: ListSpecialtiesQuery): Promise<{
  specialties: SpecialtyOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const where: any = {};

  if (query.isActive !== undefined) {
    where.isActive = query.isActive;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [specialties, total] = await Promise.all([
    prisma.specialty.findMany({
      where,
      orderBy: { name: "asc" },
      skip,
      take: limit,
    }),
    prisma.specialty.count({ where }),
  ]);

  return {
    specialties,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getSpecialty(id: string): Promise<SpecialtyOutput> {
  const specialty = await getSpecialtyById(id);
  if (!specialty) {
    throw ApiError.notFound("SPECIALTY_NOT_FOUND", "Specialty not found");
  }
  return specialty;
}

export async function createSpecialty(input: CreateSpecialtyInput): Promise<SpecialtyOutput> {
  const existingByName = await prisma.specialty.findUnique({ where: { name: input.name } });
  if (existingByName) {
    throw ApiError.conflict("SPECIALTY_NAME_EXISTS", "Specialty with this name already exists");
  }

  const existingBySlug = await prisma.specialty.findUnique({ where: { slug: input.slug } });
  if (existingBySlug) {
    throw ApiError.conflict("SPECIALTY_SLUG_EXISTS", "Specialty with this slug already exists");
  }

  const specialty = await prisma.specialty.create({
    data: {
      name: input.name,
      slug: input.slug,
      description: input.description,
      isActive: input.isActive ?? true,
    },
  });

  return specialty;
}

export async function updateSpecialty(id: string, input: UpdateSpecialtyInput): Promise<SpecialtyOutput> {
  const specialty = await getSpecialtyById(id);
  if (!specialty) {
    throw ApiError.notFound("SPECIALTY_NOT_FOUND", "Specialty not found");
  }

  if (input.name && input.name !== specialty.name) {
    const existingByName = await prisma.specialty.findUnique({ where: { name: input.name } });
    if (existingByName) {
      throw ApiError.conflict("SPECIALTY_NAME_EXISTS", "Specialty with this name already exists");
    }
  }

  if (input.slug && input.slug !== specialty.slug) {
    const existingBySlug = await prisma.specialty.findUnique({ where: { slug: input.slug } });
    if (existingBySlug) {
      throw ApiError.conflict("SPECIALTY_SLUG_EXISTS", "Specialty with this slug already exists");
    }
  }

  const updated = await prisma.specialty.update({
    where: { id },
    data: {
      name: input.name,
      slug: input.slug,
      description: input.description,
      isActive: input.isActive,
    },
  });

  return updated;
}

export async function deleteSpecialty(id: string): Promise<void> {
  const specialty = await getSpecialtyById(id);
  if (!specialty) {
    throw ApiError.notFound("SPECIALTY_NOT_FOUND", "Specialty not found");
  }

  // Check if any physiotherapist is using this specialty
  const count = await prisma.physiotherapistSpecialty.count({ where: { specialtyId: id } });
  if (count > 0) {
    throw ApiError.badRequest("SPECIALTY_IN_USE", "Cannot delete specialty that is assigned to physiotherapists");
  }

  await prisma.specialty.delete({ where: { id } });
}

async function getPhysiotherapistIdFromUser(reqUser: { sub: string; role: string; clinicId: string | null }): Promise<string> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden("FORBIDDEN", "Only physiotherapists can manage their specialties");
  }

  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: { userId: reqUser.sub },
    select: { id: true },
  });

  if (!physiotherapist) {
    throw ApiError.notFound("PHYSIOTHERAPIST_NOT_FOUND", "Physiotherapist profile not found");
  }

  return physiotherapist.id;
}

export async function getMySpecialties(
  reqUser: { sub: string; role: string; clinicId: string | null }
): Promise<PhysiotherapistSpecialtyOutput[]> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const specialties = await prisma.physiotherapistSpecialty.findMany({
    where: { physiotherapistId },
    include: { specialty: true },
    orderBy: { createdAt: "desc" },
  });

  return specialties.map((ps) => ({
    id: ps.id,
    physiotherapistId: ps.physiotherapistId,
    specialtyId: ps.specialtyId,
    specialty: ps.specialty,
    createdAt: ps.createdAt,
  }));
}

export async function addMySpecialty(
  reqUser: { sub: string; role: string; clinicId: string | null },
  input: AddPhysiotherapistSpecialtyInput
): Promise<PhysiotherapistSpecialtyOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const specialty = await getSpecialtyById(input.specialtyId);
  if (!specialty) {
    throw ApiError.notFound("SPECIALTY_NOT_FOUND", "Specialty not found");
  }

  if (!specialty.isActive) {
    throw ApiError.badRequest("SPECIALTY_INACTIVE", "Cannot add inactive specialty");
  }

  const existing = await prisma.physiotherapistSpecialty.findUnique({
    where: {
      physiotherapistId_specialtyId: {
        physiotherapistId,
        specialtyId: input.specialtyId,
      },
    },
  });

  if (existing) {
    throw ApiError.conflict("SPECIALTY_ALREADY_ADDED", "Specialty already added to your profile");
  }

  const ps = await prisma.physiotherapistSpecialty.create({
    data: {
      physiotherapistId,
      specialtyId: input.specialtyId,
    },
    include: { specialty: true },
  });

  return {
    id: ps.id,
    physiotherapistId: ps.physiotherapistId,
    specialtyId: ps.specialtyId,
    specialty: ps.specialty,
    createdAt: ps.createdAt,
  };
}

export async function removeMySpecialty(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: RemovePhysiotherapistSpecialtyParam
): Promise<void> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await prisma.physiotherapistSpecialty.findUnique({
    where: {
      physiotherapistId_specialtyId: {
        physiotherapistId,
        specialtyId: params.specialtyId,
      },
    },
  });

  if (!existing) {
    throw ApiError.notFound("SPECIALTY_NOT_FOUND", "Specialty not found in your profile");
  }

  await prisma.physiotherapistSpecialty.delete({
    where: { id: existing.id },
  });
}