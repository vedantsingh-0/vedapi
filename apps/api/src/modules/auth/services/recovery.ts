import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";
import type { ResetInput } from "../schemas/auth.js";
import { hashPassword } from "../utils/password.js";
import { checkPhone, consumePhone } from "./firebase.js";
import { checkCode, consumeCode } from "./verification.js";

const invalid = () =>
  ApiError.badRequest(
    "RECOVERY_UNAVAILABLE",
    "Could not reset the password. Use the verified contact on your account or contact Vedapi.",
  );

export async function resetPassword(input: ResetInput) {
  const { phone, email, password } = input;
  const proof = phone
    ? await checkPhone(phone, input.firebaseIdToken)
    : await checkCode(email!, input.emailCode, "recovery");
  const eligible: Prisma.UserWhereInput = {
    ...(phone
      ? { phone, phoneVerified: { not: null } }
      : { email, emailVerified: { not: null } }),
    OR: [
      { role: "PATIENT", accountStatus: "ACTIVE" },
      {
        role: "PHYSIOTHERAPIST",
        accountStatus: "ACTIVE",
        physiotherapist: { isActive: true, verificationStatus: "VERIFIED" },
      },
      {
        role: "PHYSIOTHERAPIST",
        accountStatus: "PENDING_VERIFICATION",
        physiotherapist: { isActive: true, verificationStatus: "PENDING" },
      },
    ],
  };
  const user = await prisma.user.findFirst({
    where: eligible,
    select: { id: true, authVersion: true },
  });
  if (!user) throw invalid();
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    if ("expiresAt" in proof) await consumePhone(tx, proof);
    else await consumeCode(tx, proof);
    const changed = await tx.user.updateMany({
      where: { ...eligible, ...user },
      data: { passwordHash, authVersion: { increment: 1 } },
    });
    if (!changed.count) throw invalid();
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
}
