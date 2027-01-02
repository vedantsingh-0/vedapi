import { updateWork, workFields, visibleWork, dueToday } from "./work.js";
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
const deskScope = (user: AccessTokenPayload) => {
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
      user: { ...active.user, role: "PATIENT" as const },
      ...(user.role === "RECEPTIONIST"
        ? { OR: [{ clinicId }, { clinicId: null }] }
        : {}),
    },
  };
};
const scope = (user: AccessTokenPayload): Prisma.IntroCallWhereInput => ({
  ...deskScope(user),
  status: { in: ["REQUESTED", "CONFIRMED"] },
});
// Delay is a clock-based dashboard hint, not a new booking status or a GPS claim.
router.get(
  "/late-visits",
  handle(async (req, res) => {
    const where: Prisma.BookingWhereInput = {
      visitType: "HOME_VISIT",
      status: "CONFIRMED",
      scheduledStart: { lt: new Date() },
      homeVisit: { status: { in: ["ACCEPTED", "ON_THE_WAY"] } },
      ...deskScope(req.user!),
      ...(req.user!.role === "RECEPTIONIST"
        ? { clinicId: req.user!.clinicId }
        : {}),
    };
    const visits = await prisma.booking.findMany({
      where,
      select: {
        id: true,
        scheduledStart: true,
        physiotherapist: { select: { displayName: true } },
        homeVisit: { select: { status: true } },
      },
      orderBy: [{ scheduledStart: "desc" }, { id: "asc" }],
      take: 51,
    });
    res.set("Cache-Control", "private, no-store").json({
      visits: visits.slice(0, 50),
      more: visits.length > 50,
    });
  }),
);
router.get(
  "/calls",
  handle(async (req, res) => {
    const { page, filter } = z
      .object({
        filter: z.enum(["today", "mine", "unclaimed"]).optional(),
        page: z.coerce.number().int().min(1).max(10000).default(1),
      })
      .strict()
      .parse(req.query);
    const where = {
      ...scope(req.user!),
      ...(filter === "today"
        ? dueToday()
        : filter === "mine"
          ? { work: { is: { ownerId: req.user!.sub } } }
          : filter === "unclaimed"
            ? { OR: [{ work: null }, { work: { is: { ownerId: null } } }] }
            : {}),
    };
    const [items, total] = await Promise.all([
      prisma.introCall.findMany({
        where,
        select: {
          ...select,
          work: { select: workFields },
          physiotherapist: { select: { displayName: true, clinicId: true } },
          physiotherapistId: true,
        },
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
    const staff =
      req.user!.role === "PLATFORM_ADMIN" && items.length
        ? await prisma.user.findMany({
            where: {
              role: "RECEPTIONIST",
              accountStatus: "ACTIVE",
              clinicId: {
                in: items.flatMap((c) =>
                  c.physiotherapist.clinicId
                    ? [c.physiotherapist.clinicId]
                    : [],
                ),
              },
              clinic: { isActive: true },
            },
            select: { id: true, name: true, clinicId: true },
            orderBy: { name: "asc" },
          })
        : [];
    const calls = items.map(({ physiotherapistId, ...c }) => ({
      ...c,
      physiotherapist: { displayName: c.physiotherapist.displayName },
      work: visibleWork(c.work, req.user!, c.physiotherapist.clinicId),
      assignees: staff
        .filter((u) => u.clinicId === c.physiotherapist.clinicId)
        .map(({ id, name }) => ({ id, name })),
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
  "/calls/:id/work",
  handle(async (req, res) => {
    const id = z.string().cuid().parse(req.params.id);
    res.json(
      await updateWork({ id, ...scope(req.user!) }, req.user!, req.body),
    );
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
        workVersion: z.number().int().min(0).optional(),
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
    const result = await changeCall(
      { id, ...scope(req.user!) },
      { ...input, staff: req.user! },
    );
    res.json(result);
  }),
);
export default router;
