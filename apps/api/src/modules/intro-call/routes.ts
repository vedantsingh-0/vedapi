import {
  openings,
  openingsFor,
  profileFields,
  publicProfile,
} from "../availability/services/discovery.js";
import { lockProvider, requireWorkingDay } from "../availability/services/holidays.js";
import { checkAvailability } from "../availability/services/availability.js";
import { indiaTime } from "../availability/services/india-time.js";
import { occupiedStatuses } from "../booking/services/occupied.js";
import { ensureCallFree } from "./schedule.js";
import type { AccessTokenPayload } from "../auth/utils/tokens.js";
import { randomBytes } from "node:crypto";
import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import { authenticate } from "../auth/middleware/auth.js";
import { authorize } from "../auth/middleware/rbac.js";

const router = Router();
router.use(authenticate, authorize("PATIENT", "PHYSIOTHERAPIST"));
export const active = {
  isActive: true,
  user: { accountStatus: "ACTIVE" as const },
};
export const verified = {
  ...active,
  verificationStatus: "VERIFIED" as const,
  user: { accountStatus: "ACTIVE" as const, role: "PHYSIOTHERAPIST" as const },
};
export const select = {
  id: true,
  preferredAt: true,
  status: true,
  phone: true,
  patient: { select: { firstName: true, lastName: true } },
  physiotherapist: { select: { displayName: true } },
  service: { select: { name: true } },
} satisfies Prisma.IntroCallSelect;

async function owner(req: Request) {
  const { sub, role } = req.user!;
  if (role === "PATIENT") {
    const patient = await prisma.patient.findFirst({
      where: {
        ...active,
        userId: sub,
        user: { accountStatus: "ACTIVE", role },
      },
      select: { id: true, clinicId: true, referralCode: true },
    });
    if (patient) return { patient, filter: { patientId: patient.id } };
  } else {
    const provider = await prisma.physiotherapist.findFirst({
      where: { ...verified, userId: sub },
      select: { id: true },
    });
    if (provider) return { filter: { physiotherapistId: provider.id } };
  }
  throw ApiError.forbidden(
    "PROFILE_REQUIRED",
    "An active patient or verified physiotherapist profile is required.",
  );
}
export function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };
}
router.get(
  "/me",
  handle(async (req, res) => {
    const { patient, filter } = await owner(req);
    const calls = await prisma.introCall.findMany({
      where: filter,
      select,
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    let referralCode = patient?.referralCode;
    if (patient && !referralCode) {
      await prisma.patient.updateMany({
        where: { id: patient.id, referralCode: null },
        data: { referralCode: randomBytes(6).toString("hex").toUpperCase() },
      });
      referralCode = (
        await prisma.patient.findUniqueOrThrow({
          where: { id: patient.id },
          select: { referralCode: true },
        })
      ).referralCode;
    }
    res.json({ calls, referralCode });
  }),
);

function eligible(
  serviceId: string,
  clinicId: string | null,
): Prisma.PhysiotherapistWhereInput {
  return {
    ...verified,
    ...(clinicId ? { clinicId } : {}),
    services: {
      some: {
        serviceId,
        isActive: true,
        service: { isActive: true, visitType: "HOME_VISIT" },
      },
    },
  };
}
router.get(
  "/providers",
  authorize("PATIENT"),
  handle(async (req, res) => {
    const { patient } = await owner(req);
    const serviceId = z.string().cuid().parse(req.query.serviceId);
    const preferred = req.query.preferredAt
      ? new Date(z.string().datetime().parse(req.query.preferredAt))
      : undefined;
    if (preferred) validateTime(preferred);
    const candidates = await prisma.physiotherapist.findMany({
      where: eligible(serviceId, patient!.clinicId),
      select: profileFields,
      orderBy: { displayName: "asc" },
      take: 100,
    });
    if (!preferred) {
      res.json({ providers: candidates.map(publicProfile) });
      return;
    }
    const providers = [];
    const alternatives = [];
    const days = await openingsFor(
      candidates.map((p) => p.id),
      preferred,
      30,
      true,
    );
    for (const p of candidates) {
      const day = days.get(p.id)!;
      const match = {
        available: day.available,
        provider: {
          ...publicProfile(p),
          availableTimes: day.availableTimes,
        },
      };
      if (match.available) providers.push(match.provider);
      else if (match.provider.availableTimes.length)
        alternatives.push(match.provider);
    }
    res.json({ providers, alternatives });
  }),
);

function validateTime(preferredAt: Date) {
  const time = preferredAt.getTime();
  const local = new Date(time + 330 * 60000);
  if (
    time <= Date.now() ||
    time > Date.now() + 30 * 86400000 ||
    local.getUTCHours() < 9 ||
    local.getUTCHours() >= 18 ||
    local.getUTCMinutes() % 30 ||
    local.getUTCSeconds() ||
    local.getUTCMilliseconds()
  )
    throw ApiError.badRequest(
      "INVALID_TIME",
      "Choose a future half-hour slot between 9 AM and 6 PM IST, within 30 days.",
    );
}
const requestBody = z
  .object({
    serviceId: z.string().cuid(),
    physiotherapistId: z.string().cuid(),
    phone: z
      .string()
      .trim()
      .regex(/^[6-9][0-9]{9}$/),
    preferredAt: z
      .string()
      .datetime()
      .transform((v) => new Date(v)),
  })
  .strict();
router.post(
  "/",
  authorize("PATIENT"),
  handle(async (req, res) => {
    const { patient } = await owner(req);
    const data = requestBody.parse(req.body);
    validateTime(data.preferredAt);
    const provider = await prisma.physiotherapist.findFirst({
      where: {
        id: data.physiotherapistId,
        ...eligible(data.serviceId, patient!.clinicId),
      },
      select: { id: true },
    });
    if (!provider)
      throw ApiError.badRequest(
        "UNAVAILABLE",
        "Choose a physiotherapist who offers this service.",
      );
    const slot = await openings(provider.id, data.preferredAt, 30, true);
    if (!slot.available)
      throw ApiError.conflict(
        "CALL_CONFLICT",
        "This time is no longer available. Find physiotherapists again to choose another time.",
      );
    try {
      const call = await prisma.$transaction(async tx => {
        await lockProvider(tx, provider.id);
        await requireWorkingDay(tx, provider.id, data.preferredAt);
        return tx.introCall.create({
          data: { ...data, patientId: patient!.id },
          select,
        });
      });
      res.status(201).json({ call });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      )
        throw ApiError.conflict(
          "INTRO_EXISTS",
          "You already have a free introductory call. Cancel an open request to choose another time.",
        );
      throw e;
    }
  }),
);

router.patch(
  "/:id",
  handle(async (req, res) => {
    const { filter, patient } = await owner(req);
    const id = z.string().cuid().parse(req.params.id);
    const { status } = z
      .object({ status: z.enum(["CANCELLED", "CONFIRMED", "COMPLETED"]) })
      .strict()
      .parse(req.body);
    if (patient && status !== "CANCELLED")
      throw ApiError.forbidden(
        "FORBIDDEN",
        "Only the assigned physiotherapist can confirm or complete a call.",
      );
    res.json(await changeCall({ id, ...filter }, { status }));
  }),
);

export async function changeCall(
  where: Prisma.IntroCallWhereInput,
  input: {
    status: "CONFIRMED" | "CANCELLED" | "COMPLETED";
    preferredAt?: Date;
    expectedAt?: Date;
    staff?: AccessTokenPayload;
    workVersion?: number;
  },
) {
  const { status, preferredAt, expectedAt } = input;
  return prisma.$transaction(async (tx) => {
    const call = await tx.introCall.findFirst({
      where,
      select: {
        id: true,
        physiotherapistId: true,
        preferredAt: true,
        status: true,
      },
    });
    if (!call) throw ApiError.notFound("NOT_FOUND", "Call not found.");
    if (expectedAt && +expectedAt !== +call.preferredAt)
      throw ApiError.conflict(
        "STALE_CALL",
        "The time changed. Refresh the queue.",
      );
    const future = +call.preferredAt > Date.now();
    if (
      (status === "CONFIRMED" &&
        call.status !== "REQUESTED" &&
        !(preferredAt && call.status === "CONFIRMED")) ||
      (status === "COMPLETED" && (future || call.status !== "CONFIRMED")) ||
      (status === "CANCELLED" &&
        !["REQUESTED", "CONFIRMED"].includes(call.status))
    )
      throw ApiError.conflict(
        "INVALID_STATUS",
        "That action is no longer available for this call.",
      );
    const start = preferredAt ?? call.preferredAt;
    if (status === "CONFIRMED") {
      validateTime(start);
      await tx.$queryRaw`SELECT id FROM physiotherapists WHERE id = ${call.physiotherapistId} FOR UPDATE`;
      const end = new Date(+start + 1800000);
      const visit = await tx.booking.findFirst({
        where: {
          physiotherapistId: call.physiotherapistId,
          status: { in: occupiedStatuses },
          scheduledStart: { lt: end },
          scheduledEnd: { gt: start },
        },
        select: { id: true },
      });
      if (visit)
        throw ApiError.conflict(
          "BOOKING_CONFLICT",
          "This call overlaps a visit. Agree on a new time with the patient.",
        );
      await ensureCallFree(tx, call.physiotherapistId, start, end, call.id);
      const { available } = await checkAvailability(
        {
          date: start.toISOString(),
          startTime: indiaTime(start),
          durationMinutes: 30,
        },
        call.physiotherapistId,
        tx,
      );
      if (!available)
        throw ApiError.conflict(
          "NOT_AVAILABLE",
          "Choose a time within the physiotherapist’s working hours.",
        );
    }
    await tx.$queryRaw`SELECT id FROM intro_calls WHERE id = ${call.id} FOR UPDATE`;
    const work = await tx.callbackWork.findUnique({
      where: { callId: call.id },
      select: { version: true, ownerId: true },
    });
    if (input.staff) {
      if ((input.workVersion ?? 0) !== (work?.version ?? 0))
        throw ApiError.conflict(
          "STALE_WORK",
          "Refresh the queue before updating this call.",
        );
      if (work?.ownerId && work.ownerId !== input.staff.sub)
        throw ApiError.forbidden(
          "OWNER_REQUIRED",
          "This call is assigned to another staff member.",
        );
    }
    const updated = await tx.introCall.updateMany({
      where: {
        ...where,
        status: call.status,
        preferredAt: call.preferredAt,
        physiotherapistId: call.physiotherapistId,
      },
      data: { status, preferredAt },
    });
    if (!updated.count)
      throw ApiError.conflict(
        "STALE_CALL",
        "The call has changed. Refresh to see its current status.",
      );
    if (work)
      await tx.callbackWork.update({
        where: { callId: call.id },
        data: { outcome: null, followUpAt: null, version: { increment: 1 } },
      });
    if (input.staff)
      await tx.callbackEvent.create({
        data: {
          callId: call.id,
          actorId: input.staff.sub,
          action: preferredAt ? "RESCHEDULED" : status,
        },
      });
    return { status, preferredAt: start };
  });
}
export default router;
