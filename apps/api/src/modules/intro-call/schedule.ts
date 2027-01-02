import type { Prisma } from "@prisma/client";
import { ApiError } from "../../common/errors/api-error.js";

export async function ensureCallFree(
  tx: Prisma.TransactionClient,
  physiotherapistId: string,
  start: Date,
  end: Date,
  except?: string,
) {
  const conflict = await tx.introCall.findFirst({
    where: {
      physiotherapistId,
      status: "CONFIRMED",
      id: except ? { not: except } : undefined,
      preferredAt: { gt: new Date(+start - 1800000), lt: end },
    },
    select: { id: true },
  });
  if (conflict)
    throw ApiError.conflict(
      "CALL_CONFLICT",
      "The physiotherapist has a confirmed call at that time. Choose a different slot.",
    );
}
