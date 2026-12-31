import { createHash } from "node:crypto";
import { initializeApp, getApps } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import type { Prisma } from "@prisma/client";
import { ApiError } from "../../../common/errors/api-error.js";

const localHost = "127.0.0.1:9099";
const localProject = "demo-vedapi";
const stagingProject = "vedapi-63962";
const invalid = () =>
  ApiError.badRequest(
    "INVALID_PHONE_PROOF",
    "Verify this mobile number again with a new code.",
  );

export function firebaseConfig() {
  const env = process.env;
  const mode = env.VEDAPI_FIREBASE_MODE;
  const host = env.FIREBASE_AUTH_EMULATOR_HOST;
  const staging = env.VEDAPI_STAGING === "true";
  if (mode === "emulator") {
    // The Admin SDK accepts unsigned tokens in emulator mode. Never permit it on Railway,
    // an external database, or a listener reachable from another machine.
    const db = new URL(env.DATABASE_URL ?? "");
    if (
      env.NODE_ENV !== "development" ||
      staging ||
      env.RAILWAY_ENVIRONMENT_ID ||
      host !== localHost ||
      db.hostname !== "127.0.0.1" ||
      db.port !== "55432" ||
      !/^\/vedapi_local$/.test(db.pathname)
    )
      throw new Error(
        "Firebase emulator requires the isolated local development database.",
      );
    return {
      mode,
      projectId: localProject,
      apiKey: "demo-vedapi-local",
    } as const;
  }
  if (host)
    throw new Error("Firebase emulator is disabled outside local development.");
  if (!mode) return null;
  const {
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_WEB_API_KEY: apiKey,
    FIREBASE_APP_ID: appId,
  } = env;
  const realSms = env.VEDAPI_ALLOW_REAL_SMS === "true";
  if (!staging || !projectId || !apiKey?.trim() || !appId?.trim())
    throw new Error(
      "Phone verification requires a complete private staging configuration.",
    );
  if (mode === "test") {
    if (
      realSms ||
      projectId !== stagingProject ||
      !/^\+91[6-9]\d{9}(,\+91[6-9]\d{9}){0,9}$/.test(
        env.VEDAPI_FIREBASE_TEST_PHONES ?? "",
      )
    )
      throw new Error(
        "Use a separate Firebase test project and a staging-only phone allowlist.",
      );
  } else if (mode === "pilot") {
    // Never accept real users on the project where fictional accounts can mint valid tokens.
    if (
      !realSms ||
      projectId === stagingProject ||
      projectId === localProject ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
      !/^1:\d+:web:[a-f0-9]+$/i.test(appId) ||
      env.VEDAPI_FIREBASE_TEST_PHONES
    )
      throw new Error(
        "Real SMS requires explicit opt-in and a separate private pilot project without test numbers.",
      );
  } else {
    throw new Error("Unsupported Firebase mode.");
  }
  return {
    mode,
    projectId,
    apiKey,
    appId,
    authDomain: projectId + ".firebaseapp.com",
  } as const;
}

export function checkPhoneEligibility(phone: string) {
  const config = firebaseConfig();
  if (!config)
    throw new ApiError(
      503,
      "VERIFICATION_UNAVAILABLE",
      "Mobile verification is unavailable here.",
    );
  if (
    config.mode === "test" &&
    !process.env.VEDAPI_FIREBASE_TEST_PHONES?.split(",").includes(phone)
  )
    throw ApiError.badRequest(
      "TEST_NUMBER_REQUIRED",
      "Use an approved Firebase test number. No SMS is sent.",
    );
  return config;
}

export async function checkPhone(phone: string, token?: string) {
  const config = checkPhoneEligibility(phone);
  if (!token) throw invalid();
  const name = "vedapi-verify-" + config.projectId;
  const app =
    getApps().find((a) => a.name === name) ??
    initializeApp({ projectId: config.projectId }, name);
  let claims: DecodedIdToken;
  try {
    claims = await getAuth(app).verifyIdToken(token);
  } catch {
    throw invalid();
  }
  const now = Math.floor(Date.now() / 1000);
  if (
    claims.firebase?.sign_in_provider !== "phone" ||
    claims.phone_number !== phone ||
    !claims.uid ||
    !Number.isInteger(claims.auth_time) ||
    claims.auth_time > now ||
    now - claims.auth_time >= 600
  )
    throw invalid();
  // Bind the proof to the original sign-in, not to the refreshable token's issue time.
  const proofKey = createHash("sha256")
    .update(JSON.stringify([config.projectId, claims.uid, claims.auth_time]))
    .digest("hex");
  return { proofKey, expiresAt: new Date((claims.auth_time + 600) * 1000) };
}

export async function consumePhone(
  tx: Prisma.TransactionClient,
  proof: Awaited<ReturnType<typeof checkPhone>>,
) {
  const now = new Date();
  if (proof.expiresAt <= now) throw invalid();
  // Account creation, sign-in and password reset share this single-use check.
  await tx.phoneProof.deleteMany({ where: { expiresAt: { lt: now } } });
  const used = await tx.phoneProof.createMany({
    data: proof,
    skipDuplicates: true,
  });
  if (!used.count) throw invalid();
}
