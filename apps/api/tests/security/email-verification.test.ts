import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { sessionPost } from "./cookie-session.js";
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
it("requires a one-use code at signup and rejects password alone", async () => {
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
  await post("login", {
    email: email.toUpperCase(),
    password,
    expectedRole: "PATIENT",
  }).expect(400);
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
  await advanceCooldown();
  const login = await sendLoginCode();
  await post("login", {
    ...login,
    password,
    expectedRole: "PHYSIOTHERAPIST",
  }).expect(403);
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
  await advanceCooldown();
  const login = await sendLoginCode();
  await post("login", { ...login, password }).expect(401);
  await post("login", { ...login, password: next }).expect(200);
  await post("login", { ...login, password: next }).expect(400);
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
  await post("login", { email, password, expectedRole: "PATIENT" }).expect(400);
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
  await post("staff/login", { email, password }).expect(400);
});

async function sendLoginCode() {
  const response = await post("login/email-code", {
    email: email.toUpperCase(),
  }).expect(202);
  expect(mail).toContain("sign-in");
  const emailCode = mail.match(/\b\d{6}\b/)![0];
  expect(response.text).not.toContain(emailCode);
  return { email, emailCode, expectedRole: "PATIENT" };
}

async function advanceCooldown() {
  await prisma.emailChallenge.updateMany({
    data: { issuedAt: new Date(Date.now() - 61000) },
  });
}

it("accepts a fresh sign-in code only once, even with concurrent requests", async () => {
  const emailCode = await send();
  const account = await post("register", { ...body, emailCode }).expect(201);
  await post("email-login", {
    email,
    emailCode,
    expectedRole: "PATIENT",
  }).expect(400);
  await post("login/email-code", { email }).expect(400);
  await advanceCooldown();
  const login = await sendLoginCode();
  await post("recovery/reset", {
    email,
    emailCode: login.emailCode,
    password: randomUUID(),
  }).expect(400);
  await post("register", { ...body, emailCode: login.emailCode }).expect(400);
  await post("email-login", {
    ...login,
    expectedRole: "PHYSIOTHERAPIST",
  }).expect(403);
  const results = await Promise.all([
    post("email-login", login),
    post("email-login", { ...login, email: email.toUpperCase() }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  const session = results.find((r) => r.status === 200)!;
  expect(session.headers["cache-control"]).toEqual("no-store");
  expect(session.body.user.id).toEqual(account.body.user.id);
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer " + session.body.accessToken)
    .expect(200);
  await post("email-login", login).expect(400);
  await post("login", { email, password, expectedRole: "PATIENT" }).expect(400);
  await advanceCooldown();
  await post("recovery/email-code", { email }).expect(202);
  const reset = mail.match(/\b\d{6}\b/)![0];
  await post("email-login", { ...login, emailCode: reset }).expect(400);
  await post("recovery/reset", {
    email,
    emailCode: reset,
    password: randomUUID(),
  }).expect(200);
  await sessionPost(session).expect(
    401,
  );
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer " + session.body.accessToken)
    .expect(403);
});

it("does not leak registered addresses, create accounts or grant staff or legacy email access", async () => {
  const login = await sendLoginCode();
  await post("email-login", {
    ...login,
    expectedRole: "PLATFORM_ADMIN",
  }).expect(400);
  await post("email-login", { ...login, password }).expect(400);
  await post("email-login", { ...login, phone: "+919000000001" }).expect(400);
  const missing = await post("email-login", login).expect(401);
  expect(await prisma.user.count({ where: { email } })).toEqual(0);
  const { hashPassword } =
    await import("../../src/modules/auth/utils/password.js");
  await prisma.user.create({
    data: {
      name: body.name,
      email,
      role: "PATIENT",
      accountStatus: "ACTIVE",
      passwordHash: await hashPassword(password),
    },
  });
  expect((await post("email-login", login).expect(401)).body).toEqual(
    missing.body,
  );
  await post("login", { email, password, expectedRole: "PATIENT" }).expect(400);
  await prisma.user.update({
    where: { email },
    data: { role: "RECEPTIONIST", emailVerified: new Date() },
  });
  expect((await post("email-login", login).expect(401)).body).toEqual(
    missing.body,
  );
  await post("staff/login", { email, password }).expect(400);
  await post("staff/login", { email, password, emailCode: login.emailCode }).expect(400);
  await post("login", { ...login, password }).expect(401);
  await advanceCooldown();
  await sendLoginCode();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("blocks failed delivery, bad guesses and expired codes for email sign-in", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await post("login/email-code", { email }).expect(503);
  await post("email-login", {
    email,
    emailCode: "111111",
    expectedRole: "PATIENT",
  }).expect(400);
  await advanceCooldown();
  const login = await sendLoginCode();
  const wrong = login.emailCode === "111111" ? "222222" : "111111";
  for (let n = 0; n < 5; n++)
    await post("email-login", { ...login, emailCode: wrong }).expect(400);
  await post("email-login", login).expect(400);
  await prisma.emailChallenge.updateMany({
    data: { attempts: 0, expiresAt: new Date(0) },
  });
  await post("email-login", login).expect(400);
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("VEDAPI_EMAIL_FROM", "");
  vi.stubEnv("VEDAPI_EMAIL_OTP_SECRET", "");
  await post("login/email-code", { email }).expect(503);
  await post("email-login", login).expect(503);
});

it("requires approval for a physiotherapist even with a verified email and correct OTP", async () => {
  const emailCode = await send();
  const applicant = await post("register", {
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
  await advanceCooldown();
  const login = { ...(await sendLoginCode()), expectedRole: "PHYSIOTHERAPIST" };
  await post("email-login", login).expect(403);
  await prisma.user.update({
    where: { email },
    data: {
      accountStatus: "ACTIVE",
      physiotherapist: {
        update: { verificationStatus: "VERIFIED", verifiedAt: new Date() },
      },
    },
  });
  const verified = await post("email-login", login).expect(200);
  expect(verified.body.user.id).toEqual(applicant.body.user.id);
  expect(verified.body.user.role).toEqual("PHYSIOTHERAPIST");
  await advanceCooldown();
  const newLogin = {
    ...(await sendLoginCode()),
    expectedRole: "PHYSIOTHERAPIST",
  };
  await prisma.user.update({
    where: { email },
    data: { accountStatus: "SUSPENDED" },
  });
  await post("email-login", newLogin).expect(403);
});

it("verifies an old email only with the original password and a fresh code", async () => {
  const { hashPassword } =
    await import("../../src/modules/auth/utils/password.js");
  const user = await prisma.user.create({
    data: {
      name: body.name,
      email,
      role: "PATIENT",
      accountStatus: "ACTIVE",
      passwordHash: await hashPassword(password),
      patient: { create: { firstName: "Legacy", lastName: "Patient", email } },
    },
  });
  const proof = await sendLoginCode();
  await post("email-login", proof).expect(401);
  await post("login", { ...proof, password: "incorrect" }).expect(401);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .emailVerified,
  ).toBeNull();
  await post("login", { ...proof, password }).expect(200);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .emailVerified,
  ).toBeInstanceOf(Date);
  await post("email-login", proof).expect(400);
  await advanceCooldown();
  await post("email-login", await sendLoginCode()).expect(200);
});

it("does not accept a login code as a document submission code", async () => {
  const proof = await sendLoginCode();
  await post("pending-documents", {
    email,
    password,
    emailCode: proof.emailCode,
    documents: { registration: { mime: "image/jpeg", data: "/9j/4AAQ" } },
  }).expect(400);
  await post("pending-documents", {
    email,
    password,
    documents: { registration: { mime: "image/jpeg", data: "/9j/4AAQ" } },
  }).expect(400);
});

it("limits a Gmail inbox to five requests across purposes in one hour", async () => {
  email = randomUUID() + "@gmail.com";
  for (const path of [
    "email-code",
    "login/email-code",
    "recovery/email-code",
    "pending-documents/email-code",
    "login/email-code",
  ]) {
    await post(path, { email: " " + email.toUpperCase() + " " }).expect(202);
    await advanceCooldown();
  }
  const denied = await post("recovery/email-code", { email }).expect(400);
  expect(denied.body.error.code).toBe("SEND_LIMIT");
  expect(fetch).toHaveBeenCalledTimes(5);
});

it("cannot sign in through a password fallback when delivery is unavailable", async () => {
  for (const key of [
    "VEDAPI_EMAIL_FROM",
    "RESEND_API_KEY",
    "VEDAPI_EMAIL_OTP_SECRET",
  ])
    vi.stubEnv(key, "");
  const settings = await request(app)
    .get("/api/auth/signup-options")
    .expect(200);
  expect(settings.body).toEqual({ emailVerification: false });
  await post("login", { email, password, expectedRole: "PATIENT" }).expect(400);
  await post("login", {
    email,
    password,
    emailCode: "123456",
    expectedRole: "PATIENT",
  }).expect(503);
  await post("login/email-code", { email }).expect(503);
  expect(fetch).not.toHaveBeenCalled();
});

it("does not renew a public session after the email is no longer verified", async () => {
  const account = await post("register", {
    ...body,
    emailCode: await send(),
  }).expect(201);
  await prisma.user.update({ where: { email }, data: { emailVerified: null } });
  await sessionPost(account).expect(
    401,
  );
});
