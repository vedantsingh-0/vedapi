import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import request from "supertest";
import app from "../../src/index.js";
import { prisma } from "../../src/db.js";

const password = randomUUID();
let mail = "";
let email = "";
const body = { name: "Test account", email, password, role: "PATIENT" };
const post = (url: string, payload: object) =>
  request(app)
    .post("/api/auth/" + url)
    .send(payload);
const send = async () => {
  const result = await post("email-code", {
    email: email.toUpperCase(),
  }).expect(202);
  const code = mail.match(/\b\d{6}\b/)![0];
  expect(result.text).not.toContain(code);
  return code;
};
beforeEach(() => {
  email = randomUUID() + "@example.test";
  body.email = email;
  vi.stubEnv("VEDAPI_EMAIL_FROM", "test@example.test");
  vi.stubEnv("RESEND_API_KEY", "test-only");
  vi.stubEnv("VEDAPI_EMAIL_OTP_SECRET", randomUUID());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options: RequestInit) => {
      expect(url).toEqual("https://api.resend.com/emails");
      const data = JSON.parse(String(options.body));
      expect(data.to).toEqual([email]);
      mail = data.text;
      return new Response("{}");
    }),
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await prisma.emailChallenge.deleteMany();
  await prisma.physiotherapist.deleteMany({ where: { user: { email } } });
  await prisma.patient.deleteMany({ where: { email } });
  await prisma.user.deleteMany({ where: { email } });
});
it("requires a one-use code at signup but never on later sign-ins", async () => {
  const settings = await request(app)
    .get("/api/auth/signup-options")
    .expect(200);
  expect(settings.body.emailVerification).toBe(true);
  await post("register", body).expect(400);
  const emailCode = await send();
  await post("email-code", { email }).expect(400);
  await post("register", {
    ...body,
    email: "another@example.test",
    emailCode,
  }).expect(400);
  const attempts = await Promise.all([
    post("register", { ...body, emailCode }),
    post("register", { ...body, emailCode }),
  ]);
  expect(attempts.map((r) => r.status).sort()).toEqual([201, 400]);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { email } })).emailVerified,
  ).toBeInstanceOf(Date);
  expect(
    await prisma.emailChallenge.count({
      where: { expiresAt: { gt: new Date() } },
    }),
  ).toBe(0);
  await post("email-code", { email }).expect(400);
  await post("register", { ...body, emailCode }).expect(400);
  await post("login", { email: email.toUpperCase(), password }).expect(200);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("limits guesses and refuses expired codes", async () => {
  const code = await send();
  const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++)
    await post("register", { ...body, emailCode: wrong }).expect(400);
  await post("register", { ...body, emailCode: code }).expect(400);
  await prisma.emailChallenge.updateMany({
    data: { attempts: 0, expiresAt: new Date(0) },
  });
  await post("register", { ...body, emailCode: code }).expect(400);
  expect(await prisma.user.count({ where: { email } })).toBe(0);
});
it("does not approve a practitioner when their email is verified", async () => {
  const emailCode = await send();
  const result = await post("register", {
    ...body,
    emailCode,
    role: "PHYSIOTHERAPIST",
    professional: {
      qualification: "BPT",
      institution: "Test university",
      rollNumber: randomUUID(),
      graduationYear: 2024,
      documents: {},
    },
  }).expect(201);
  expect(result.body.user.accountStatus).toBe("PENDING_VERIFICATION");
  expect(result.body.accessToken).toBeUndefined();
  await post("login", { email, password }).expect(403);
});
it("does not activate a code following failed delivery", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await post("email-code", { email }).expect(503);
  expect(
    (await prisma.emailChallenge.findFirstOrThrow()).expiresAt.getTime(),
  ).toBeLessThanOrEqual(Date.now());
  await post("register", { ...body, emailCode: "000001" }).expect(400);
});

it("separates email signup and recovery, and accepts a reset code only once", async () => {
  const emailCode = await send();
  const next = randomUUID();
  await post("recovery/reset", { email, emailCode, password: next }).expect(
    400,
  );
  await post("register", { ...body, emailCode }).expect(201);
  await post("recovery/email-code", { email }).expect(400);
  await prisma.emailChallenge.updateMany({
    data: { issuedAt: new Date(Date.now() - 61000) },
  });
  await post("recovery/email-code", { email: email.toUpperCase() }).expect(202);
  expect(mail).toContain("password reset");
  const resetCode = mail.match(/\b\d{6}\b/)![0];
  await post("register", { ...body, emailCode: resetCode }).expect(400);
  const reset = {
    email: email.toUpperCase(),
    emailCode: resetCode,
    password: next,
  };
  await post("recovery/reset", reset).expect(200);
  await post("recovery/reset", reset).expect(400);
  await post("login", { email, password }).expect(401);
  await post("login", { email, password: next }).expect(200);
});

it("does not disclose an unknown account or allow staff and legacy contacts to reset", async () => {
  const response = await post("recovery/email-code", { email }).expect(202);
  const emailCode = mail.match(/\b\d{6}\b/)![0];
  const reset = { email, emailCode, password: randomUUID() };
  const missing = await post("recovery/reset", reset).expect(400);
  const { hashPassword } =
    await import("../../src/modules/auth/utils/password.js");
  await prisma.user.create({
    data: {
      email,
      name: body.name,
      role: "PATIENT",
      accountStatus: "ACTIVE",
      passwordHash: await hashPassword(password),
    },
  });
  await post("login", { email, password }).expect(200);
  expect((await post("recovery/reset", reset).expect(400)).body).toEqual(
    missing.body,
  );
  await prisma.user.update({
    where: { email },
    data: { role: "PLATFORM_ADMIN", emailVerified: new Date() },
  });
  expect((await post("recovery/reset", reset).expect(400)).body).toEqual(
    missing.body,
  );
  await prisma.emailChallenge.updateMany({
    data: { issuedAt: new Date(Date.now() - 61000) },
  });
  expect(
    (await post("recovery/email-code", { email }).expect(202)).body,
  ).toEqual(response.body);
  await post("staff/login", { email, password }).expect(200);
});
