import { afterEach, it, expect, vi } from "vitest";
import request from "supertest";
import app from "../../src/index.js";

const phone = "+919000000001";
const password = "fixture-only";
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
  expect(options.body).not.toHaveProperty("phoneVerification");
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
  const email = "fixture@example.test";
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

it("does not allow a phone or password-only login", async () => {
  await post("login", { phone, password }).expect(400);
  await post("login", {
    email: "fixture@example.test",
    password,
    expectedRole: "PATIENT",
  }).expect(400);
  await post("staff/login", { phone, password }).expect(400);
  await post("pending-documents/email-code", { phone }).expect(400);
});
