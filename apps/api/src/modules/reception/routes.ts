import type { AccessTokenPayload } from "../auth/utils/tokens.js";
import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import { authenticate } from "../auth/middleware/auth.js";
import { authorize } from "../auth/middleware/rbac.js";
import { ApiError } from "../../common/errors/api-error.js";
import { occupiedStatuses } from "../booking/services/occupied.js";
import {
  changeCall,
  handle,
  select,
  verified,
  active,
} from "../intro-call/routes.js";

const router = Router();
router.use(authenticate, authorize("RECEPTIONIST", "PLATFORM_ADMIN"));
const scope = (user: AccessTokenPayload): Prisma.IntroCallWhereInput => {
  const clinicId = user.clinicId;
  if (user.role === "RECEPTIONIST" && !clinicId)
    throw ApiError.forbidden("CLINIC_REQUIRED", "No clinic assigned.");
  return {
    physiotherapist: {
      ...verified,
      ...(user.role === "RECEPTIONIST"
        ? {
            clinicId,
            clinic: { isActive: true },
            user: { ...verified.user, clinicId },
          }
        : {}),
    },
    patient: {
      ...active,
      user: { ...active.user, role: "PATIENT" },
      ...(user.role === "RECEPTIONIST"
        ? { OR: [{ clinicId }, { clinicId: null }] }
        : {}),
    },
    status: { in: ["REQUESTED", "CONFIRMED"] },
  };
};
router.get(
  "/calls",
  handle(async (req, res) => {
    const { page } = z
      .object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
      .strict()
      .parse(req.query);
    const where = scope(req.user!);
    const [items, total] = await Promise.all([
      prisma.introCall.findMany({
        where,
        select: { ...select, physiotherapistId: true },
        orderBy: [{ preferredAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * 20,
        take: 20,
      }),
      prisma.introCall.count({ where }),
    ]);
    const visits = items.length
      ? await prisma.booking.findMany({
          where: {
            status: { in: occupiedStatuses },
            OR: items.map((c) => ({
              physiotherapistId: c.physiotherapistId,
              scheduledStart: { lt: new Date(+c.preferredAt + 1800000) },
              scheduledEnd: { gt: c.preferredAt },
            })),
          },
          select: {
            physiotherapistId: true,
            scheduledStart: true,
            scheduledEnd: true,
          },
        })
      : [];
    const calls = items.map(({ physiotherapistId, ...c }) => ({
      ...c,
      conflict: visits.some(
        (v) =>
          v.physiotherapistId === physiotherapistId &&
          +v.scheduledStart < +c.preferredAt + 1800000 &&
          v.scheduledEnd > c.preferredAt,
      ),
    }));
    res
      .set("Cache-Control", "private, no-store")
      .json({ calls, total, page, pages: Math.ceil(total / 20) });
  }),
);
router.patch(
  "/calls/:id",
  handle(async (req, res) => {
    const id = z.string().cuid().parse(req.params.id);
    const input = z
      .object({
        status: z.enum(["CONFIRMED", "CANCELLED", "COMPLETED"]),
        preferredAt: z
          .string()
          .datetime()
          .transform((s) => new Date(s))
          .optional(),
        patientAgreed: z.literal(true).optional(),
        expectedAt: z
          .string()
          .datetime()
          .transform((s) => new Date(s)),
      })
      .strict()
      .parse(req.body);
    if (
      input.preferredAt &&
      (input.status !== "CONFIRMED" || !input.patientAgreed)
    )
      throw ApiError.badRequest(
        "CONSENT_REQUIRED",
        "Confirm the new time with the patient first.",
      );
    const result = await changeCall({ id, ...scope(req.user!) }, input);
    res.json(result);
  }),
);
export default router;
