import type { Prisma } from "@prisma/client";
import jwt from "jsonwebtoken";
import { prisma } from "../../../db.js";
import { createHmac } from "crypto";

const ACCESS_TOKEN_SECRET = process.env.JWT_SECRET!;
const REFRESH_TOKEN_SECRET = process.env.JWT_REFRESH_SECRET!;
const ACCESS_TOKEN_EXPIRY = process.env.JWT_ACCESS_TOKEN_EXPIRY || "15m";
const REFRESH_TOKEN_EXPIRY = process.env.JWT_REFRESH_TOKEN_EXPIRY || "7d";

const REFRESH_TOKEN_HMAC_KEY = process.env.JWT_REFRESH_SECRET!;

export interface AccessTokenPayload {
  tokenId?: string;
  sub: string;
  authVersion?: number;
  email: string | null;
  role: string;
  clinicId: string | null;
}

export interface RefreshTokenPayload {
  sessionId: string;
  role: string;
  sub: string;
  authVersion?: number;
  tokenId: string;
}

export function generateAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, ACCESS_TOKEN_SECRET, {
    audience: "vedapi-access-v2",
    expiresIn: ACCESS_TOKEN_EXPIRY as jwt.SignOptions["expiresIn"],
  });
}

export function generateRefreshToken(payload: RefreshTokenPayload): string {
  return jwt.sign(payload, REFRESH_TOKEN_SECRET, {
    audience: "vedapi-refresh-v2",
    expiresIn: REFRESH_TOKEN_EXPIRY as jwt.SignOptions["expiresIn"],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    return jwt.verify(token, ACCESS_TOKEN_SECRET, {
      algorithms: ["HS256"],
      audience: "vedapi-access-v2",
    }) as AccessTokenPayload;
  } catch {
    return null;
  }
}

export function verifyRefreshToken(token: string): RefreshTokenPayload | null {
  try {
    return jwt.verify(token, REFRESH_TOKEN_SECRET, {
      algorithms: ["HS256"],
      audience: "vedapi-refresh-v2",
    }) as RefreshTokenPayload;
  } catch {
    return null;
  }
}

function hmacRefreshToken(token: string): string {
  return createHmac("sha256", REFRESH_TOKEN_HMAC_KEY)
    .update(token)
    .digest("hex");
}

export async function createRefreshTokenRecord(
  tokenId: string,
  userId: string,
  token: string,
  userAgent?: string,
  ipAddress?: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  const tokenHash = hmacRefreshToken(token);
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7); // 7 days

  await db.refreshToken.create({
    data: {
      id: tokenId,
      userId,
      tokenHash,
      userAgent,
      ipAddress,
      expiresAt,
    },
  });
}

export async function validateRefreshToken(
  token: string,
  sessionId: string,
): Promise<{
  userId: string;
  tokenId: string;
  role: string;
  authVersion: number;
} | null> {
  const payload = verifyRefreshToken(token);
  if (!payload?.tokenId || payload.sessionId !== sessionId) return null;

  const tokenHash = hmacRefreshToken(token);

  const storedToken = await prisma.refreshToken.findUnique({
    where: { id: payload.tokenId },
    include: { user: { select: { authVersion: true } } },
  });

  if (!storedToken || storedToken.userId !== payload.sub) return null;
  if ((payload.authVersion ?? 0) !== storedToken.user.authVersion) return null;
  if (storedToken.revokedAt) return null;
  if (storedToken.expiresAt < new Date()) return null;

  if (storedToken.tokenHash !== tokenHash) return null;

  return {
    userId: storedToken.userId,
    tokenId: storedToken.id,
    role: payload.role,
    authVersion: storedToken.user.authVersion,
  };
}

export async function revokeRefreshToken(
  tokenId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  // Only one concurrent refresh can consume a given token.
  const { count } = await db.refreshToken.updateMany({
    where: { id: tokenId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return count === 1;
}

export async function revokeAllUserRefreshTokens(
  userId: string,
): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function cleanupExpiredRefreshTokens(): Promise<void> {
  await prisma.refreshToken.deleteMany({
    where: {
      OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { not: null } }],
    },
  });
}
