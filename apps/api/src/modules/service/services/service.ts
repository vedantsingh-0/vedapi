import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type {
  CreateServiceInput,
  UpdateServiceInput,
  ListServicesQuery,
  AddPhysiotherapistServiceInput,
  UpdatePhysiotherapistServiceInput,
  RemovePhysiotherapistServiceParam,
} from "../schemas/service.js";

export interface ServiceOutput {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  visitType: "HOME_VISIT" | "CLINIC_VISIT";
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PhysiotherapistServiceOutput {
  id: string;
  physiotherapistId: string;
  serviceId: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  service: ServiceOutput;
}

async function getServiceById(id: string): Promise<ServiceOutput | null> {
  const service = await prisma.service.findUnique({
    where: { id },
  });
  return service;
}

export async function listServices(query: ListServicesQuery): Promise<{
  services: ServiceOutput[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const where: Prisma.ServiceWhereInput = {};

  if (query.visitType) {
    where.visitType = query.visitType;
  }

  if (query.isActive !== undefined) {
    where.isActive = query.isActive;
  }

  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;

  const [services, total] = await Promise.all([
    prisma.service.findMany({
      where,
      orderBy: { name: "asc" },
      skip,
      take: limit,
    }),
    prisma.service.count({ where }),
  ]);

  return {
    services,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getService(id: string): Promise<ServiceOutput> {
  const service = await getServiceById(id);
  if (!service) {
    throw ApiError.notFound("SERVICE_NOT_FOUND", "Service not found");
  }
  return service;
}

export async function createService(
  input: CreateServiceInput,
): Promise<ServiceOutput> {
  const existingByName = await prisma.service.findUnique({
    where: { name: input.name },
  });
  if (existingByName) {
    throw ApiError.conflict(
      "SERVICE_NAME_EXISTS",
      "Service with this name already exists",
    );
  }

  const existingBySlug = await prisma.service.findUnique({
    where: { slug: input.slug },
  });
  if (existingBySlug) {
    throw ApiError.conflict(
      "SERVICE_SLUG_EXISTS",
      "Service with this slug already exists",
    );
  }

  const service = await prisma.service.create({
    data: {
      name: input.name,
      slug: input.slug,
      description: input.description,
      visitType: input.visitType,
      isActive: input.isActive ?? true,
    },
  });

  return service;
}

export async function updateService(
  id: string,
  input: UpdateServiceInput,
): Promise<ServiceOutput> {
  const service = await getServiceById(id);
  if (!service) {
    throw ApiError.notFound("SERVICE_NOT_FOUND", "Service not found");
  }

  if (input.name && input.name !== service.name) {
    const existingByName = await prisma.service.findUnique({
      where: { name: input.name },
    });
    if (existingByName) {
      throw ApiError.conflict(
        "SERVICE_NAME_EXISTS",
        "Service with this name already exists",
      );
    }
  }

  if (input.slug && input.slug !== service.slug) {
    const existingBySlug = await prisma.service.findUnique({
      where: { slug: input.slug },
    });
    if (existingBySlug) {
      throw ApiError.conflict(
        "SERVICE_SLUG_EXISTS",
        "Service with this slug already exists",
      );
    }
  }

  const updated = await prisma.service.update({
    where: { id },
    data: {
      name: input.name,
      slug: input.slug,
      description: input.description,
      visitType: input.visitType,
      isActive: input.isActive,
    },
  });

  return updated;
}

async function getPhysiotherapistIdFromUser(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<string> {
  if (reqUser.role !== "PHYSIOTHERAPIST") {
    throw ApiError.forbidden(
      "FORBIDDEN",
      "Only physiotherapists can manage their services",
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

export async function getMyServices(reqUser: {
  sub: string;
  role: string;
  clinicId: string | null;
}): Promise<PhysiotherapistServiceOutput[]> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const services = await prisma.physiotherapistService.findMany({
    where: { physiotherapistId },
    include: { service: true },
    orderBy: { createdAt: "desc" },
  });

  return services.map((ps) => ({
    id: ps.id,
    physiotherapistId: ps.physiotherapistId,
    serviceId: ps.serviceId,
    isActive: ps.isActive,
    createdAt: ps.createdAt,
    updatedAt: ps.updatedAt,
    service: ps.service,
  }));
}

export async function addMyService(
  reqUser: { sub: string; role: string; clinicId: string | null },
  input: AddPhysiotherapistServiceInput,
): Promise<PhysiotherapistServiceOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const service = await getServiceById(input.serviceId);
  if (!service) {
    throw ApiError.notFound("SERVICE_NOT_FOUND", "Service not found");
  }

  if (!service.isActive) {
    throw ApiError.badRequest(
      "SERVICE_INACTIVE",
      "Cannot add inactive service",
    );
  }

  const existing = await prisma.physiotherapistService.findUnique({
    where: {
      physiotherapistId_serviceId: {
        physiotherapistId,
        serviceId: input.serviceId,
      },
    },
  });

  if (existing) {
    throw ApiError.conflict(
      "SERVICE_ALREADY_ADDED",
      "Service already added to your profile",
    );
  }

  const ps = await prisma.physiotherapistService.create({
    data: {
      physiotherapistId,
      serviceId: input.serviceId,
      isActive: true,
    },
    include: { service: true },
  });

  return {
    id: ps.id,
    physiotherapistId: ps.physiotherapistId,
    serviceId: ps.serviceId,
    isActive: ps.isActive,
    createdAt: ps.createdAt,
    updatedAt: ps.updatedAt,
    service: ps.service,
  };
}

export async function updateMyService(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: RemovePhysiotherapistServiceParam,
  input: UpdatePhysiotherapistServiceInput,
): Promise<PhysiotherapistServiceOutput> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await prisma.physiotherapistService.findUnique({
    where: {
      physiotherapistId_serviceId: {
        physiotherapistId,
        serviceId: params.serviceId,
      },
    },
    include: { service: true },
  });

  if (!existing) {
    throw ApiError.notFound(
      "SERVICE_NOT_FOUND",
      "Service not found in your profile",
    );
  }

  const updated = await prisma.physiotherapistService.update({
    where: { id: existing.id },
    data: { isActive: input.isActive },
    include: { service: true },
  });

  return {
    id: updated.id,
    physiotherapistId: updated.physiotherapistId,
    serviceId: updated.serviceId,
    isActive: updated.isActive,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    service: updated.service,
  };
}

export async function removeMyService(
  reqUser: { sub: string; role: string; clinicId: string | null },
  params: RemovePhysiotherapistServiceParam,
): Promise<void> {
  const physiotherapistId = await getPhysiotherapistIdFromUser(reqUser);

  const existing = await prisma.physiotherapistService.findUnique({
    where: {
      physiotherapistId_serviceId: {
        physiotherapistId,
        serviceId: params.serviceId,
      },
    },
  });

  if (!existing) {
    throw ApiError.notFound(
      "SERVICE_NOT_FOUND",
      "Service not found in your profile",
    );
  }

  await prisma.physiotherapistService.delete({
    where: { id: existing.id },
  });
}
