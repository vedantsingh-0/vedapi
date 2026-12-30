import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db.js";
import { ApiError } from "../../../common/errors/api-error.js";

const minute = 60000;
const invalid = () =>
  ApiError.badRequest(
    "INVALID_CODE",
    "Enter the latest six-digit email code, or request a new one.",
  );
export function emailEnabled() {
  const {
    VEDAPI_EMAIL_FROM: from,
    RESEND_API_KEY: key,
    VEDAPI_EMAIL_OTP_SECRET: secret,
  } = process.env;
  if (!from && !key && !secret) return false;
  if (
    !from ||
    !key ||
    !secret ||
    secret.length < 32 ||
    secret === process.env.JWT_SECRET ||
    secret === process.env.JWT_REFRESH_SECRET
  )
    throw new Error("Incomplete or invalid signup email configuration");
  return true;
}
function hash(value: string) {
  return createHmac("sha256", process.env.VEDAPI_EMAIL_OTP_SECRET!)
    .update(value)
    .digest("hex");
}
function address(email: string) {
  return hash("address:" + email);
}
function codeDigest(email: string, code: string) {
  return hash("signup:" + email + ":" + code);
}
const limited = () =>
  ApiError.badRequest(
    "SEND_LIMIT",
    "Please wait before requesting another code.",
  );
export async function sendCode(email: string) {
  if (!emailEnabled())
    throw ApiError.badRequest(
      "EMAIL_DISABLED",
      "Email verification is not enabled here.",
    );
  const now = new Date();
  const addressKey = address(email);
  const code = randomInt(1000000).toString().padStart(6, "0");
  const digest = codeDigest(email, code);
  const data = {
    digest,
    issuedAt: now,
    expiresAt: new Date(+now + 10 * minute),
    attempts: 0,
  };
  // Bound mail volume even when a caller rotates addresses. Serialize the short
  // quota check, never hold a database connection while calling the mail provider.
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
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + process.env.RESEND_API_KEY,
      },
      body: JSON.stringify({
        from: process.env.VEDAPI_EMAIL_FROM,
        to: [email],
        subject: "Your Vedapi signup code",
        text:
          "Your Vedapi signup code is " +
          code +
          ". It expires in 10 minutes. Do not share it. If you did not request this, ignore this email.",
      }),
    });
    if (!response.ok) throw new Error("Delivery rejected");
  } catch {
    await prisma.emailChallenge.updateMany({
      where: { addressKey, digest },
      data: { expiresAt: now },
    });
    throw new ApiError(
      503,
      "EMAIL_UNAVAILABLE",
      "We couldn't send the code. Try again in a minute.",
    );
  }
}
export async function checkCode(email: string, code?: string) {
  if (!emailEnabled()) return null;
  if (!code) throw invalid();
  const addressKey = address(email);
  const record = await prisma.emailChallenge.findUnique({
    where: { addressKey },
  });
  if (!record || record.attempts >= 5 || +record.expiresAt <= Date.now())
    throw invalid();
  const digest = codeDigest(email, code);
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
  const used = await tx.emailChallenge.deleteMany({
    where: { ...proof, expiresAt: { gt: new Date() }, attempts: { lt: 5 } },
  });
  if (!used.count) throw invalid();
}
