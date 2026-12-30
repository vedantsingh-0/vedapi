import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";

import { deliver, requireDelivery, type Channel } from "./delivery.js";
const minute = 60000;
const invalid = () =>
  ApiError.badRequest(
    "INVALID_CODE",
    "Enter the latest six-digit code, or request a new one.",
  );

function hash(channel: Channel, value: string) {
  const secret =
    channel === "phone"
      ? process.env.VEDAPI_SMS_OTP_SECRET
      : process.env.VEDAPI_EMAIL_OTP_SECRET;
  return createHmac("sha256", secret!)
    .update(channel + ":" + value)
    .digest("hex");
}
function address(channel: Channel, target: string) {
  return hash(channel, "address:" + target);
}
function codeDigest(channel: Channel, target: string, code: string) {
  return hash(channel, "signup:" + target + ":" + code);
}
const limited = () =>
  ApiError.badRequest(
    "SEND_LIMIT",
    "Please wait before requesting another code.",
  );
export async function sendCode(channel: Channel, target: string) {
  requireDelivery(channel);
  const now = new Date();
  const addressKey = address(channel, target);
  const code = randomInt(1000000).toString().padStart(6, "0");
  const digest = codeDigest(channel, target, code);
  const data = {
    digest,
    issuedAt: now,
    expiresAt: new Date(0),
    attempts: 0,
  };
  // Bound SMS and email volume even when a caller rotates addresses. Serialize the short
  // quota check, never hold a database connection while calling the delivery provider.
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(709359842)`;
    await tx.emailChallenge.deleteMany({
      where: { windowStart: { lt: new Date(+now - 60 * minute) } },
    });
    const previous = await tx.emailChallenge.findUnique({
      where: { addressKey },
    });
    if (
      previous &&
      (+now - +previous.issuedAt < minute || previous.sentCount >= 5)
    )
      throw limited();
    const budget = await tx.emailChallenge.aggregate({
      _sum: { sentCount: true },
    });
    if ((budget._sum.sentCount ?? 0) >= 120) throw limited();
    await tx.emailChallenge.upsert({
      where: { addressKey },
      create: { addressKey, ...data, windowStart: now },
      update: { ...data, sentCount: { increment: 1 } },
    });
  });
  try {
    await deliver(channel, target, code);
    const activated = await prisma.emailChallenge.updateMany({
      where: { addressKey, digest, issuedAt: now },
      data: { expiresAt: new Date(+now + 10 * minute) },
    });
    if (!activated.count) throw new Error("Code superseded");
  } catch {
    throw new ApiError(
      503,
      "DELIVERY_FAILED",
      "We couldn't send the code. Try again in a minute.",
    );
  }
}
export async function checkCode(
  channel: Channel,
  target: string,
  code?: string,
) {
  requireDelivery(channel);
  if (!code) throw invalid();
  const addressKey = address(channel, target);
  const record = await prisma.emailChallenge.findUnique({
    where: { addressKey },
  });
  if (!record || record.attempts >= 5 || +record.expiresAt <= Date.now())
    throw invalid();
  const digest = codeDigest(channel, target, code);
  if (!timingSafeEqual(Buffer.from(digest), Buffer.from(record.digest))) {
    await prisma.emailChallenge.updateMany({
      where: { addressKey, digest: record.digest, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
    throw invalid();
  }
  return { addressKey, digest };
}
export async function consumeCode(
  tx: Prisma.TransactionClient,
  proof: NonNullable<Awaited<ReturnType<typeof checkCode>>>,
) {
  // A consumed code must not reset the per-recipient or service-wide send budget.
  const used = await tx.emailChallenge.updateMany({
    data: { expiresAt: new Date(0) },
    where: { ...proof, expiresAt: { gt: new Date() }, attempts: { lt: 5 } },
  });
  if (!used.count) throw invalid();
}
