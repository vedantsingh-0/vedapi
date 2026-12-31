import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import { getApps, initializeApp } from "firebase-admin/app";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import request from "supertest";
import app from "../../src/index.js";
import { prisma } from "../../src/db.js";
import { signupOptions } from "../../src/modules/auth/services/delivery.js";

let phone = "+919000000001";
let index = 0;
const password = randomUUID();
const email = randomUUID() + "@example.test";
const body = { name: "Mobile user", phone, password, role: "PATIENT" };
const post = (url: string, payload: object) =>
  request(app)
    .post("/api/auth/" + url)
    .send(payload);
const projectId = "vedapi-63962";
const firebaseIdToken = "test-id-token";
const appName = "vedapi-verify-" + projectId;
const auth = getAuth(
  getApps().find((a) => a.name === appName) ??
    initializeApp({ projectId }, appName),
);
const claims = () =>
  ({
    uid: "verified-user",
    phone_number: phone,
    auth_time: Math.floor(Date.now() / 1000),
    firebase: { sign_in_provider: "phone", identities: {} },
  }) as DecodedIdToken;
function configure() {
  vi.stubEnv("VEDAPI_STAGING", "true");
  vi.stubEnv("VEDAPI_FIREBASE_MODE", "test");
  vi.stubEnv("FIREBASE_PROJECT_ID", projectId);
  vi.stubEnv("FIREBASE_WEB_API_KEY", "test-only");
  vi.stubEnv("FIREBASE_APP_ID", "test-app");
  vi.stubEnv("VEDAPI_FIREBASE_TEST_PHONES", phone + ",+919000000009");
}
beforeEach(() => {
  phone = "+91900000000" + ++index;
  body.phone = phone;
  configure();
  vi.spyOn(auth, "verifyIdToken").mockImplementation(async (token) => {
    if (token !== firebaseIdToken) throw new Error("private provider detail");
    return claims();
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await prisma.phoneProof.deleteMany();
  await prisma.physiotherapist.deleteMany({ where: { user: { phone } } });
  await prisma.patient.deleteMany({ where: { user: { phone } } });
  await prisma.user.deleteMany({ where: { phone } });
});

it("normalizes mobile numbers and requires one code only at signup", async () => {
  expect(signupOptions().phoneVerification).toBe(true);
  await post("register", body).expect(400);
  await post("phone-code", { phone }).expect(404);
  await post("phone-test", { phone: "09000000001" }).expect(200);
  await post("phone-test", { phone: "8000000003" }).expect(400);
  await post("phone-test", { phone: "+44123456789" }).expect(400);
  await post("register", { ...body, phoneCode: "123456" }).expect(400);
  await post("register", {
    ...body,
    phone: "+919000000009",
    firebaseIdToken,
  }).expect(400);
  await post("register", { ...body, email, firebaseIdToken }).expect(400);
  await post("register", {
    ...body,
    phone: "09000000001",
    firebaseIdToken,
  }).expect(201);
  const user = await prisma.user.findUniqueOrThrow({
    where: { phone },
    include: { patient: true },
  });
  expect(await prisma.phoneProof.count()).toBe(1);
  expect(await prisma.emailChallenge.count()).toBe(0);
  expect(user.phoneVerified).toBeInstanceOf(Date);
  expect(user.email).toBeNull();
  expect(user.emailVerified).toBeNull();
  expect(user.patient?.phone).toBe(phone);
  await post("register", { ...body, firebaseIdToken }).expect(409);
  const calls = vi.mocked(auth.verifyIdToken).mock.calls.length;
  const login = await post("login", { phone: "9000000001", password }).expect(
    200,
  );
  await post("staff/login", { phone, password }).expect(401);
  await post("login", {
    phone,
    password,
    expectedRole: "PHYSIOTHERAPIST",
  }).expect(403);
  await post("login", { phone, password: password + "wrong" }).expect(401);
  expect(auth.verifyIdToken).toHaveBeenCalledTimes(calls);
  expect(
    JSON.parse(
      Buffer.from(login.body.accessToken.split(".")[1], "base64url").toString(),
    ),
  ).not.toHaveProperty("phone");
  await prisma.user.update({
    where: { phone },
    data: { accountStatus: "SUSPENDED" },
  });
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer " + login.body.accessToken)
    .expect(403);
  await post("refresh", { refreshToken: login.body.refreshToken }).expect(403);
});
it("refuses invalid proofs without returning sensitive provider errors", async () => {
  const res = await post("register", {
    ...body,
    firebaseIdToken: "not-a-token",
  }).expect(400);
  expect(res.text).not.toContain("private provider detail");
  const now = Math.floor(Date.now() / 1000);
  for (const fields of [
    { firebase: { sign_in_provider: "password", identities: {} } },
    { auth_time: now - 601 },
    { auth_time: now + 60 },
    { phone_number: undefined },
    { uid: "" },
  ]) {
    vi.mocked(auth.verifyIdToken).mockResolvedValueOnce({
      ...claims(),
      ...fields,
    });
    await post("register", { ...body, firebaseIdToken }).expect(400);
  }
  expect(await prisma.user.count({ where: { phone } })).toBe(0);
});
it("rejects unsigned tokens using the real Admin SDK in hosted mode", async () => {
  vi.restoreAllMocks();
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    ...claims(),
    sub: "verified-user",
    aud: projectId,
    iss: "https://securetoken.google.com/" + projectId,
    iat: now,
    exp: now + 3600,
  };
  const encode = (data: object) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const unsigned =
    encode({ alg: "none", typ: "JWT" }) + "." + encode(payload) + ".";
  await post("register", { ...body, firebaseIdToken: unsigned }).expect(400);
  expect(await prisma.user.count({ where: { phone } })).toBe(0);
});
it("fails closed when disabled, incomplete, or not staging", async () => {
  vi.stubEnv("FIREBASE_PROJECT_ID", "different-project");
  expect(() => signupOptions()).toThrow();
  configure();
  vi.stubEnv("FIREBASE_WEB_API_KEY", "");
  expect(() => signupOptions()).toThrow();
  vi.stubEnv("VEDAPI_FIREBASE_MODE", "");
  await post("phone-test", { phone }).expect(503);
  await post("register", { ...body, firebaseIdToken }).expect(503);
  configure();
  vi.stubEnv("VEDAPI_STAGING", "false");
  expect(() => signupOptions()).toThrow();
  vi.stubEnv("VEDAPI_FIREBASE_MODE", "emulator");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("NODE_ENV", "production");
  expect(() => signupOptions()).toThrow();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("DATABASE_URL", "postgresql://example.invalid:55432/vedapi_local");
  expect(() => signupOptions()).toThrow();
});
it("limits hosted signups to test numbers without returning the allowlist", async () => {
  const res = await request(app).get("/api/auth/signup-options").expect(200);
  expect(res.body.firebase.mode).toBe("test");
  expect(res.text).not.toContain(phone);
  await post("register", {
    ...body,
    phone: "+918000000003",
    firebaseIdToken,
  }).expect(400);
  expect(auth.verifyIdToken).not.toHaveBeenCalled();
});
it("prevents replay across concurrent attempts and does not approve clinicians", async () => {
  const applicant = {
    ...body,
    firebaseIdToken,
    role: "PHYSIOTHERAPIST",
    professional: {
      qualification: "BPT",
      institution: "Test institution",
      rollNumber: randomUUID(),
      graduationYear: 2024,
      documents: {},
    },
  };
  const results = await Promise.all([
    post("register", applicant),
    post("register", applicant),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
  expect(
    results.find((r) => r.status === 201)?.body.accessToken,
  ).toBeUndefined();
  await post("login", { phone, password }).expect(403);
  const newPassword = randomUUID();
  vi.mocked(auth.verifyIdToken).mockResolvedValue({
    ...claims(),
    auth_time: claims().auth_time - 2,
  });
  await post("recovery/reset", {
    phone,
    firebaseIdToken,
    password: newPassword,
  }).expect(200);
  await post("login", { phone, password: newPassword }).expect(403);
  await post("pending-documents", {
    phone,
    password: newPassword,
    licenseNumber: "TEST-" + randomUUID(),
    documents: {
      registration: {
        mime: "application/pdf",
        data: Buffer.from("%PDF-1.4\nTest certificate").toString("base64"),
      },
    },
  }).expect(201);
  expect(
    (
      await prisma.physiotherapist.findFirstOrThrow({
        where: { user: { phone } },
      })
    ).verificationStatus,
  ).toBe("PENDING");
});

it("requires a fresh phone proof, rotates the password and invalidates every session", async () => {
  const original = claims();
  vi.mocked(auth.verifyIdToken).mockResolvedValue(original);
  const initial = await post("register", { ...body, firebaseIdToken }).expect(
    201,
  );
  const second = await post("login", { phone, password }).expect(200);
  const next = randomUUID();
  const reset = { phone: phone.slice(-10), firebaseIdToken, password: next };
  await post("recovery/reset", reset).expect(400);
  await post("recovery/reset", { ...reset, email }).expect(400);
  await post("recovery/reset", { ...reset, role: "PLATFORM_ADMIN" }).expect(
    400,
  );
  await post("recovery/reset", { ...reset, password: "short" }).expect(400);
  const fresh = { ...original, auth_time: original.auth_time - 1 };
  vi.mocked(auth.verifyIdToken).mockResolvedValue(fresh);
  await post("recovery/reset", { ...reset, phone: "+919000000009" }).expect(
    400,
  );
  const results = await Promise.all([
    post("recovery/reset", reset),
    post("recovery/reset", reset),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  expect(results.find((r) => r.status === 200)?.body).toEqual({
    message: "Password updated. Sign in again.",
  });
  for (const session of [initial.body, second.body]) {
    await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer " + session.accessToken)
      .expect(403);
    await post("refresh", { refreshToken: session.refreshToken }).expect(401);
  }
  await post("login", { phone, password }).expect(401);
  const signed = await post("login", { phone, password: next }).expect(200);
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer " + signed.body.accessToken)
    .expect(200);
  await post("refresh", { refreshToken: signed.body.refreshToken }).expect(200);
});

it("does not recover accounts with an unverified phone or a suspended status", async () => {
  await post("register", { ...body, firebaseIdToken }).expect(201);
  vi.mocked(auth.verifyIdToken).mockResolvedValue({
    ...claims(),
    auth_time: claims().auth_time - 1,
  });
  const reset = { phone, firebaseIdToken, password: randomUUID() };
  await prisma.user.update({
    where: { phone },
    data: { email, phoneVerified: null },
  });
  await post("recovery/reset", reset).expect(400);
  await post("login", { phone, password }).expect(401);
  await post("login", { email, password }).expect(200);
  await prisma.user.update({
    where: { phone },
    data: { phoneVerified: new Date(), accountStatus: "SUSPENDED" },
  });
  await post("recovery/reset", reset).expect(400);
});
