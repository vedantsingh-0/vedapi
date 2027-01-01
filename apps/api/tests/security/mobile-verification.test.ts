import { randomUUID } from "node:crypto";
import { afterEach, it, expect, vi } from "vitest";
import request from "supertest";
import app from "../../src/index.js";
import { prisma } from "../../src/db.js";
import { hashPassword } from "../../src/modules/auth/utils/password.js";

const phone = "+919000000001";
const password = randomUUID();
const post = (url: string, payload: object) =>
  request(app)
    .post("/api/auth/" + url)
    .send(payload);

afterEach(() => {
  vi.unstubAllEnvs();
});

it("does not expose SMS options or endpoints even with legacy SMS settings", async () => {
  vi.stubEnv("VEDAPI_FIREBASE_MODE", "pilot");
  vi.stubEnv("VEDAPI_ALLOW_REAL_SMS", "true");
  vi.stubEnv("FIREBASE_PROJECT_ID", "test-only");
  const options = await request(app)
    .get("/api/auth/signup-options")
    .expect(200);
  expect(options.body.phoneVerification).toBe(false);
  expect(options.body).not.toHaveProperty("firebase");
  for (const path of [
    "phone-login",
    "phone-code",
    "phone-check",
    "phone-test",
  ]) {
    await post(path, { phone, firebaseIdToken: "old-token" }).expect(404);
  }
});

it("rejects phone and mixed proofs at signup, login and reset", async () => {
  const email = randomUUID() + "@example.test";
  for (const [route, extras] of [
    ["register", { name: "Patient", password }],
    ["recovery/reset", { password }],
    ["email-login", { expectedRole: "PATIENT" }],
  ] as const) {
    const proof = { email, emailCode: "123456" };
    for (const invalid of [
      { phone, firebaseIdToken: "old-token" },
      { ...proof, phone },
      { ...proof, firebaseIdToken: "old-token" },
      { email },
    ]) {
      const result = await post(route, { ...extras, ...invalid }).expect(400);
      expect(result.body.error.code).toBe("VALIDATION_ERROR");
    }
  }
});

it("allows only verified legacy mobile accounts to use password sign-in", async () => {
  const user = await prisma.user.create({
    data: {
      name: "Legacy patient",
      phone,
      phoneVerified: new Date(),
      passwordHash: await hashPassword(password),
      role: "PATIENT",
      accountStatus: "ACTIVE",
    },
  });
  try {
    await post("login", { phone: "9000000001", password }).expect(200);
    await post("staff/login", { phone, password }).expect(401);
    await post("login", { phone, password: "incorrect" }).expect(401);
    await prisma.user.update({
      where: { id: user.id },
      data: { phoneVerified: null, email: randomUUID() + "@example.test" },
    });
    await post("login", { phone, password }).expect(401);
  } finally {
    await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
});
