import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import request from "supertest";
import app from "../../src/index.js";
import { prisma } from "../../src/db.js";
import { signupOptions } from "../../src/modules/auth/services/delivery.js";

const phone = "+919000000001";
const password = randomUUID();
const email = randomUUID() + "@example.test";
const body = { name: "Mobile user", phone, password, role: "PATIENT" };
const post = (url: string, payload: object) =>
  request(app)
    .post("/api/auth/" + url)
    .send(payload);
let code = "";
beforeEach(() => {
  code = "";
  vi.stubEnv("MSG91_AUTH_KEY", "test-only");
  vi.stubEnv("MSG91_TEMPLATE_ID", "test-template");
  vi.stubEnv("MSG91_SENDER_ID", "TESTID");
  vi.stubEnv("VEDAPI_SMS_OTP_SECRET", randomUUID());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, opts: RequestInit) => {
      expect(url).toBe("https://control.msg91.com/api/v5/flow");
      expect(opts.headers).toMatchObject({ authkey: "test-only" });
      const sent = JSON.parse(String(opts.body));
      expect(sent).toMatchObject({
        template_id: "test-template",
        sender: "TESTID",
        recipients: [{ mobiles: phone.slice(1) }],
      });
      code = sent.recipients[0].OTP;
      expect(code).toMatch(/^\d{6}$/);
      return Response.json({ type: "success" });
    }),
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await prisma.emailChallenge.deleteMany();
  await prisma.physiotherapist.deleteMany({ where: { user: { phone } } });
  await prisma.patient.deleteMany({ where: { user: { phone } } });
  await prisma.user.deleteMany({ where: { phone } });
});

it("normalizes mobile numbers and requires one code only at signup", async () => {
  expect(signupOptions().phoneVerification).toBe(true);
  await post("register", body).expect(400);
  const response = await post("phone-code", { phone: "9000000001" }).expect(
    202,
  );
  expect(response.text).not.toContain(code);
  await post("phone-code", { phone: "91 9000000001" }).expect(400);
  await post("register", {
    ...body,
    phone: "+919000000002",
    phoneCode: code,
  }).expect(400);
  await post("register", { ...body, email, phoneCode: code }).expect(400);
  await post("register", {
    ...body,
    phoneCode: code,
    phone: "09000000001",
  }).expect(201);
  const user = await prisma.user.findUniqueOrThrow({
    where: { phone },
    include: { patient: true },
  });
  expect(user.phoneVerified).toBeInstanceOf(Date);
  expect(user.email).toBeNull();
  expect(user.emailVerified).toBeNull();
  expect(user.patient?.phone).toBe(phone);
  await post("register", { ...body, phoneCode: code }).expect(400);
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
  expect(fetch).toHaveBeenCalledTimes(1);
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
it("does not enable a rejected SMS and does not leak a provider error", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ type: "error", message: "private provider detail" }),
  );
  const res = await post("phone-code", { phone }).expect(503);
  expect(res.text).not.toContain("private provider detail");
  await post("register", { ...body, phoneCode: "000001" }).expect(400);
  expect(
    (await prisma.emailChallenge.findFirstOrThrow()).expiresAt.getTime(),
  ).toBe(0);
});
it("does not accept unverified numbers or a disabled channel", async () => {
  vi.stubEnv("MSG91_AUTH_KEY", "");
  expect(() => signupOptions()).toThrow();
  for (const key of [
    "MSG91_TEMPLATE_ID",
    "MSG91_SENDER_ID",
    "VEDAPI_SMS_OTP_SECRET",
  ])
    vi.stubEnv(key, "");
  await post("phone-code", { phone }).expect(503);
  await post("register", { ...body, phoneCode: "123456" }).expect(503);
  await post("phone-code", { phone: "+44123456789" }).expect(400);
  await post("register", { ...body, email }).expect(400);
  await post("register", {
    name: body.name,
    password,
    email,
    emailCode: "123456",
  }).expect(503);
  expect(fetch).not.toHaveBeenCalled();
});
it("prevents replay across concurrent attempts and does not approve clinicians", async () => {
  await post("phone-code", { phone }).expect(202);
  const applicant = {
    ...body,
    phoneCode: code,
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
  await post("pending-documents", {
    phone,
    password,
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
it("locks a code after five failed guesses", async () => {
  await post("phone-code", { phone }).expect(202);
  const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++)
    await post("register", { ...body, phoneCode: wrong }).expect(400);
  await post("register", { ...body, phoneCode: code }).expect(400);
  expect(await prisma.user.count({ where: { phone } })).toBe(0);
});
