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

it("exposes only email verification and no phone endpoints", async () => {
  vi.stubEnv("RESEND_API_KEY", "fixture-only");
  vi.stubEnv("VEDAPI_EMAIL_FROM", "sender@example.test");
  vi.stubEnv("VEDAPI_EMAIL_OTP_SECRET", "fixture-only".repeat(4));
  const options = await request(app)
    .get("/api/auth/signup-options")
    .expect(200);
  expect(options.body).toEqual({ emailVerification: true });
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
