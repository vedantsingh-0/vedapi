import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import { ApiError } from "../../common/errors/api-error.js";
import type { AccessTokenPayload } from "../auth/utils/tokens.js";
import { indiaDay, homeStart } from "../availability/services/india-time.js";

export const workFields = {
  ownerId: true,
  version: true,
  followUpAt: true,
  outcome: true,
  owner: {
    select: { name: true, role: true, clinicId: true, accountStatus: true },
  },
} satisfies Prisma.CallbackWorkSelect;
type Work = Prisma.CallbackWorkGetPayload<{ select: typeof workFields }> | null;
export function visibleWork(
  work: Work,
  user: AccessTokenPayload,
  clinicId: string | null,
) {
  const owner = work?.owner;
  const valid =
    owner?.accountStatus === "ACTIVE" &&
    (owner.role === "PLATFORM_ADMIN" ||
      (owner.role === "RECEPTIONIST" && owner.clinicId === clinicId));
  return {
    owner: valid ? owner.name : null,
    mine: !!valid && work?.ownerId === user.sub,
    version: work?.version ?? 0,
    followUpAt: work?.followUpAt ?? null,
    outcome: work?.outcome ?? null,
  };
}
export function dueToday(): Prisma.IntroCallWhereInput {
  const end = new Date(+homeStart(indiaDay(new Date()), "00:00") + 86400000);
  return {
    OR: [
      { work: { is: { followUpAt: { lt: end } } } },
      {
        preferredAt: { lt: end },
        OR: [{ work: null }, { work: { is: { followUpAt: null } } }],
      },
    ],
  };
}
export async function updateWork(
  where: Prisma.IntroCallWhereInput,
  user: AccessTokenPayload,
  raw: unknown,
) {
  const { version, action, ownerId, followUpAt } = z
    .object({
      version: z.number().int().min(0),
      action: z.enum(["CLAIM", "RELEASE", "ASSIGN", "NO_ANSWER", "CALL_BACK"]),
      ownerId: z.string().cuid().optional(),
      followUpAt: z
        .string()
        .datetime()
        .transform((v) => new Date(v))
        .optional(),
    })
    .strict()
    .parse(raw);
  const follow = action === "NO_ANSWER" || action === "CALL_BACK";
  const admin = user.role === "PLATFORM_ADMIN";
  if (
    (action === "ASSIGN") !== !!ownerId ||
    follow !== !!followUpAt ||
    (followUpAt &&
      (+followUpAt <= Date.now() || +followUpAt > Date.now() + 30 * 86400000))
  )
    throw ApiError.badRequest(
      "INVALID_TASK",
      "Choose a valid assignment or a retry time within the next 30 days.",
    );
  if (ownerId && !admin)
    throw ApiError.forbidden(
      "ADMIN_REQUIRED",
      "Only an administrator can assign calls.",
    );
  return prisma.$transaction(async (tx) => {
    const initial = await tx.introCall.findFirst({
      where,
      select: { id: true },
    });
    if (!initial) throw ApiError.notFound("NOT_FOUND", "Call not found.");
    await tx.$queryRaw`SELECT id FROM intro_calls WHERE id = ${initial.id} FOR UPDATE`;
    const call = await tx.introCall.findFirst({
      where,
      select: {
        id: true,
        physiotherapist: { select: { clinicId: true } },
        work: { select: workFields },
      },
    });
    if (!call) throw ApiError.notFound("NOT_FOUND", "Call not found.");
    const clinicId = call.physiotherapist.clinicId;
    const current = visibleWork(call.work, user, clinicId);
    if (
      current.version !== version ||
      (action === "CLAIM" && current.owner !== null)
    )
      throw ApiError.conflict(
        "STALE_WORK",
        "This call has changed. Refresh the queue.",
      );
    if (
      (follow || action === "RELEASE") &&
      !current.mine &&
      !(admin && action === "RELEASE")
    )
      throw ApiError.forbidden(
        "OWNER_REQUIRED",
        "Only the assigned staff member can record a follow-up.",
      );
    if (
      ownerId &&
      (!clinicId ||
        !(await tx.user.findFirst({
          where: {
            id: ownerId,
            role: "RECEPTIONIST",
            accountStatus: "ACTIVE",
            clinicId,
            clinic: { isActive: true },
          },
          select: { id: true },
        })))
    )
      throw ApiError.badRequest(
        "INVALID_OWNER",
        "Select an active receptionist at this clinic.",
      );
    const data = {
      ownerId: action === "RELEASE" ? null : (ownerId ?? user.sub),
      ...(follow ? { outcome: action, followUpAt } : {}),
    };
    const updated = await tx.callbackWork.upsert({
      where: { callId: call.id },
      create: { callId: call.id, ...data },
      update: { ...data, version: { increment: 1 } },
      select: workFields,
    });
    await tx.callbackEvent.create({
      data: { callId: call.id, actorId: user.sub, action },
    });
    return visibleWork(updated, user, clinicId);
  });
}
