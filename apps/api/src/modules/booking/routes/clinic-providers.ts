import { occupiedStatuses } from "../services/occupied.js";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import { authenticate } from "../../auth/middleware/auth.js";
import { authorize } from "../../auth/middleware/rbac.js";
import { checkAvailability } from "../../availability/services/availability.js";
import { indiaDay, indiaTime } from "../../availability/services/india-time.js";

const router = Router();
const query = z
  .object({
    serviceId: z.string().cuid(),
    scheduledStart: z.string().datetime(),
    durationMinutes: z.coerce.number().int().min(15).max(480),
    page: z.coerce.number().int().min(1).max(1000).default(1),
  })
  .strict();

router.get("/", authenticate, authorize("PATIENT"), async (req, res, next) => {
  try {
    const input = query.parse(req.query);
    const start = new Date(input.scheduledStart);
    const end = new Date(start.getTime() + input.durationMinutes * 60000);
    if (
      start <= new Date() ||
      start.getUTCSeconds() ||
      start.getUTCMilliseconds() ||
      indiaDay(start) !== indiaDay(end)
    )
      throw ApiError.badRequest(
        "INVALID_DATE",
        "Choose a future time within one day.",
      );
    const patient = await prisma.patient.findFirst({
      where: {
        userId: req.user!.sub,
        isActive: true,
        user: { accountStatus: "ACTIVE", role: "PATIENT" },
      },
      select: { clinicId: true },
    });
    if (!patient)
      throw ApiError.forbidden(
        "PROFILE_REQUIRED",
        "An active patient profile is required.",
      );
    const candidates = await prisma.physiotherapist.findMany({
      where: {
        isActive: true,
        verificationStatus: "VERIFIED",
        user: { accountStatus: "ACTIVE", role: "PHYSIOTHERAPIST" },
        ...(patient.clinicId ? { clinicId: patient.clinicId } : {}),
        clinic: { isActive: true, address: { not: null } },
        services: {
          some: {
            serviceId: input.serviceId,
            isActive: true,
            service: { isActive: true, visitType: "CLINIC_VISIT" },
          },
        },
        introCalls: {
          none: {
            status: "CONFIRMED",
            preferredAt: { gt: new Date(+start - 1800000), lt: end },
          },
        },
        bookings: {
          none: {
            status: {
              in: occupiedStatuses,
            },
            scheduledStart: { lt: end },
            scheduledEnd: { gt: start },
          },
        },
      },
      select: {
        id: true,
        displayName: true,
        clinic: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
      },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: 100,
    });
    const providers = [];
    for (let i = 0; i < candidates.length; i += 8) {
      const checked = await Promise.all(
        candidates.slice(i, i + 8).map(async (p) => {
          const { available } = await checkAvailability(
            {
              date: indiaDay(start),
              startTime: indiaTime(start),
              durationMinutes: input.durationMinutes,
            },
            p.id,
          );
          return available ? p : null;
        }),
      );
      providers.push(...checked.filter((p) => p !== null));
    }
    const offset = (input.page - 1) * 10;
    res.json({
      providers: providers.slice(offset, offset + 10),
      totalPages: Math.max(1, Math.ceil(providers.length / 10)),
    });
  } catch (e) {
    next(e);
  }
});
export default router;
