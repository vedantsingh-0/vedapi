import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type {
  CreateServiceAreaInput,
  UpdateServiceAreaInput,
  ListServiceAreasQuery,
  ServiceAreaIdParam,
} from "../schemas/service-area.js";

export interface ServiceAreaOutput {
  id: string;
  physiotherapistId: string;
  name: string;
  city: string;
  state: string;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusKm: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

async function getServiceAreaById(
  id: string,
): Promise<ServiceAreaOutput | null> {
  const serviceArea = await prisma.serviceArea.findUnique({
    where: { id },
  });
  return serviceArea;
}

async function getPhysiotherapistIdFromUser(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<string> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only physiotherapists can manage their service areas",
    );
  }

  const physiotherapist = await prisma.physiotherapist.findUnique({
    where: {
      userId: reqUser.sub,
      isActive: true,
      verificationStatus: "VERIFIED",
      user: { accountStatus: "ACTIVE" },
    },
    select: { id: true },
  });

  if (!physiotherapist) {
    throw ApiError.notFound(
      "PHYSIOTHERAPIST_NOT_FOUND",
      "Physiotherapist profile not found",
    );
  }

  return physiotherapist.id;
}

export async function listServiceAreas(query: ListServiceAreasQuery): Promise<{
  serviceAreas: ServiceAreaOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const where: Prisma.ServiceAreaWhereInput = {};

  if (query.city) {
    where.city = { contains: query.city, mode: "insensitive" };
  }

  if (query.state) {
    where.state = { contains: query.state, mode: "insensitive" };
  }

  if (query.isActive !== undefined) {
    where.isActive = query.isActive;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [serviceAreas, total] = await Promise.all([
    prisma.serviceArea.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.serviceArea.count({ where }),
  ]);

  return {
    serviceAreas,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getServiceArea(id: string): Promise<ServiceAreaOutput> {
  const serviceArea = await getServiceAreaById(id);
  if (!serviceArea) {
    throw ApiError.notFound("SERVICE_AREA_NOT_FOUND", "Service area not found");
  }
  return serviceArea;
}

export async function createServiceArea(
  reqUser: { sub: string; role: string; clinicId: string | null },
  input: CreateServiceAreaInput,
): Promise<ServiceAreaOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const serviceArea = await prisma.$transaction(async (tx) => {
    if (input.name.startsWith("Varanasi: ")) {
      await tx.$queryRaw`SELECT id FROM physiotherapists WHERE id = ${physiotherapistId} FOR UPDATE`;
      const present = await tx.serviceArea.findFirst({
        where: { physiotherapistId, name: input.name },
      });
      if (present)
        throw ApiError.conflict(
          "AREA_ALREADY_ADDED",
          "This area is already on your profile. Reload your settings.",
        );
    }
    return tx.serviceArea.create({
      data: {
        physiotherapistId,
        name: input.name,
        city: input.city,
        state: input.state,
        postalCode: input.postalCode,
        latitude: input.latitude,
        longitude: input.longitude,
        radiusKm: input.radiusKm ?? 10,
        isActive: input.isActive ?? true,
      },
    });
  });

  return serviceArea;
}

export async function updateServiceArea(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: ServiceAreaIdParam,
  input: UpdateServiceAreaInput,
): Promise<ServiceAreaOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await getServiceAreaById(params.id);
  if (!existing) {
    throw ApiError.notFound("SERVICE_AREA_NOT_FOUND", "Service area not found");
  }

  if (existing.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot modify another physiotherapist's service area",
    );
  }

  if (
    input.name?.startsWith("Varanasi: ") &&
    input.name !== existing.name &&
    (await prisma.serviceArea.findFirst({
      where: { physiotherapistId, name: input.name },
    }))
  )
    throw ApiError.conflict(
      "AREA_ALREADY_ADDED",
      "This area is already on your profile.",
    );
  const updated = await prisma.serviceArea.update({
    where: { id: params.id },
    data: {
      name: input.name,
      city: input.city,
      state: input.state,
      postalCode: input.postalCode,
      latitude: input.latitude,
      longitude: input.longitude,
      radiusKm: input.radiusKm,
      isActive: input.isActive,
    },
  });

  return updated;
}

export async function deleteServiceArea(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: ServiceAreaIdParam,
): Promise<void> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await getServiceAreaById(params.id);
  if (!existing) {
    throw ApiError.notFound("SERVICE_AREA_NOT_FOUND", "Service area not found");
  }

  if (existing.physiotherapistId !== physiotherapistId) {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Cannot delete another physiotherapist's service area",
    );
  }

  await prisma.serviceArea.delete({ where: { id: params.id } });
}

export async function getMyServiceAreas(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<ServiceAreaOutput[]> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const serviceAreas = await prisma.serviceArea.findMany({
    where: { physiotherapistId },
    orderBy: { createdAt: "desc" },
  });

  return serviceAreas;
}
