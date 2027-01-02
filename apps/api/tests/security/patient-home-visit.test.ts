import { cookie, sessionPost } from "./cookie-session.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID, generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { homeVisitZone } from "../../src/modules/home-visit/services/coverage.js";
import { checkPolicies } from "./realtime-fixture.js";
import { DayOfWeek, PrismaClient, type Role } from "@prisma/client";
import request from "supertest";
import app from "../../src/index.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";

// Exercise the full registration transaction with a local-only delivery fixture.
import { sendCode } from "../../src/modules/auth/services/verification.js";
import * as delivery from "../../src/modules/auth/services/delivery.js";
process.env.VEDAPI_EMAIL_OTP_SECRET = randomUUID();
const localCodes = new Map<string, string>();
process.env.VEDAPI_EMAIL_FROM = "fixture@example.test";
process.env.RESEND_API_KEY = "fixture-only";
vi.spyOn(delivery, "deliver").mockImplementation(async (target, code) => {
  localCodes.set(target, code);
});
async function codeFor(email: string) {
  if (!localCodes.has(email)) await sendCode(email);
  return localCodes.get(email)!;
}
const db = new PrismaClient();
async function requestCode(email: string, purpose: "login" | "documents") {
  // Advance the isolated fixture by one quota window between workflow steps.
  await db.emailChallenge.updateMany({
    data: {
      issuedAt: new Date(Date.now() - 61000),
      windowStart: new Date(Date.now() - 3601000),
    },
  });
  const endpoint =
    purpose === "login" ? "login/email-code" : "pending-documents/email-code";
  await request(app)
    .post("/api/auth/" + endpoint)
    .send({ email })
    .expect(202);
  return localCodes.get(email)!;
}
async function loginProof(
  credentials: { email: string; password: string },
  expectedRole = "PHYSIOTHERAPIST",
) {
  return {
    ...credentials,
    expectedRole,
    emailCode: await requestCode(credentials.email, "login"),
  };
}
const run = randomUUID();
const users: string[] = [];
let serviceId: string,
  addressId: string,
  provider: string,
  otherProvider: string;
let patient: string,
  other: string,
  therapist: string,
  otherTherapist: string,
  patientId: string;
const day = new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10);
const date = day + "T00:00:00.000Z";
const start = new Date(day + "T09:00:00+05:30").toISOString();
const auth = (token: string) => "Bearer " + token;
const search = (token: string, time = start, address = addressId) =>
  request(app)
    .get("/api/home-visits/eligible-providers")
    .set("Authorization", auth(token))
    .query({
      serviceId,
      patientAddressId: address,
      scheduledStart: time,
      durationMinutes: 45,
    });
const book = (
  token: string,
  key: string,
  startTime = "09:00",
  physiotherapistId = provider,
  address = addressId,
) =>
  request(app)
    .post("/api/bookings")
    .set("Authorization", auth(token))
    .set("Idempotency-Key", key)
    .send({
      serviceId,
      patientAddressId: address,
      visitType: "HOME_VISIT",
      physiotherapistId,
      date,
      startTime,
      durationMinutes: 45,
    });
async function person(role: Role, n: string) {
  const user = await db.user.create({
    data: {
      name: n,
      email: run + n + "@example.test",
      passwordHash: "test-only",
      role,
      accountStatus: "ACTIVE",
    },
  });
  users.push(user.id);
  return {
    id: user.id,
    token: generateAccessToken({
      sub: user.id,
      email: user.email,
      role,
      clinicId: null,
    }),
  };
}
beforeAll(async () => {
  const a = await person("PATIENT", "patient"),
    b = await person("PATIENT", "other");
  patient = a.token;
  other = b.token;
  patientId = (
    await db.patient.create({
      data: { userId: a.id, firstName: "A", lastName: "Test" },
    })
  ).id;
  await db.patient.create({
    data: { userId: b.id, firstName: "B", lastName: "Test" },
  });
  addressId = (
    await db.patientAddress.create({
      data: {
        patientId,
        label: "Home",
        addressLine1: "Test apartment",
        locality: "Nagwa",
        city: "Varanasi",
        state: "Uttar Pradesh",
        postalCode: "221005",
      },
    })
  ).id;
  serviceId = (
    await db.service.create({
      data: { name: run, slug: run, visitType: "HOME_VISIT" },
    })
  ).id;
  for (const n of ["one", "two"]) {
    const p = await person("PHYSIOTHERAPIST", n);
    const row = await db.physiotherapist.create({
      data: {
        userId: p.id,
        displayName: n,
        verificationStatus: "VERIFIED",
        services: { create: { serviceId } },
        serviceAreas: {
          create: {
            name: "Test",
            city: "Varanasi",
            state: "Uttar Pradesh",
            postalCode: "221005",
          },
        },
        availabilitySlots: {
          create: Object.values(DayOfWeek).map((dayOfWeek) => ({
            dayOfWeek,
            startTime: "09:00",
            endTime: n === "one" ? "12:00" : "17:00",
          })),
        },
      },
    });
    if (n === "one") {
      provider = row.id;
      therapist = p.token;
    } else {
      otherProvider = row.id;
      otherTherapist = p.token;
    }
  }
  await db.availabilityException.create({
    data: {
      physiotherapistId: otherProvider,
      date: new Date(date),
      type: "LEAVE",
    },
  });
});
afterAll(async () => {
  const where = { serviceId };
  await db.idempotencyKey.deleteMany({ where: { userId: { in: users } } });
  await db.booking.deleteMany({ where });
  await db.physiotherapistService.deleteMany({ where });
  await db.physiotherapist.deleteMany({ where: { userId: { in: users } } });
  await db.patient.deleteMany({ where: { userId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  if (serviceId) await db.service.delete({ where: { id: serviceId } });
  await db.emailChallenge.deleteMany();
  await db.$disconnect();
});
describe("Therapist availability", () => {
  it("paginates weekly hours without returning another therapist's slots", async () => {
    const result = await request(app)
      .get("/api/availability?page=2&limit=3")
      .set("Authorization", auth(therapist));
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      page: 2,
      limit: 3,
      total: 7,
      totalPages: 3,
    });
    expect(result.body.slots).toHaveLength(3);
    expect(
      result.body.slots.every(
        (row: { physiotherapistId: string }) =>
          row.physiotherapistId === provider,
      ),
    ).toBe(true);
    const exceptions = await request(app)
      .get("/api/availability/exceptions?page=1&limit=100")
      .set("Authorization", auth(therapist));
    expect(exceptions.status).toBe(200);
    expect(exceptions.body.exceptions).toEqual([]);
    expect(
      (
        await request(app)
          .get("/api/availability")
          .set("Authorization", auth(patient))
      ).status,
    ).toBe(403);
  });
});
describe("Patient home visit flow", () => {
  it("requires an independent clinician application and approval before granting a session", async () => {
    const credentials = {
      email: run + "clinician@example.test",
      password: randomUUID(),
    };
    const registration = {
      mime: "application/pdf",
      data: Buffer.from("%PDF-1.4\nSample certificate").toString("base64"),
    };
    const applicant = {
      ...credentials,
      role: "PHYSIOTHERAPIST",
      name: "Test applicant",
      professional: {
        qualification: "BPT",
        institution: "Test institution",
        licenseNumber: run,
        documents: { registration },
      },
    };
    const register = (body: object) =>
      request(app).post("/api/auth/register").send(body);
    await register({
      ...applicant,
      role: "PLATFORM_ADMIN",
      professional: undefined,
    }).expect(400);
    await register({ ...applicant, professional: undefined }).expect(400);
    await register({ ...applicant, verificationStatus: "VERIFIED" }).expect(
      400,
    );
    await register({ ...applicant, clinicId: provider }).expect(400);
    await register({
      ...applicant,
      role: "RECEPTIONIST",
      professional: undefined,
    }).expect(400);
    await register({
      ...applicant,
      professional: { ...applicant.professional, documents: undefined },
    }).expect(400);
    await register({
      ...applicant,
      professional: {
        ...applicant.professional,
        documents: { registration: { ...registration, mime: "image/png" } },
      },
    }).expect(400);
    const signup = await register({
      ...applicant,
      emailCode: await codeFor(applicant.email),
    }).expect(201);
    const user = signup.body.user;
    users.push(user.id);
    expect(user.accountStatus).toBe("PENDING_VERIFICATION");
    expect(signup.body).not.toHaveProperty("accessToken");
    expect(signup.body).not.toHaveProperty("refreshToken");
    expect(await db.refreshToken.count({ where: { userId: user.id } })).toBe(0);
    const profile = await db.physiotherapist.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(profile).toMatchObject({
      licenseNumber: run,
      qualification: "BPT",
      institution: "Test institution",
      verificationStatus: "PENDING",
    });
    const file = await db.professionalDocument.findFirstOrThrow({
      where: { physiotherapistId: profile.id },
    });
    expect(file.encrypted.includes(Buffer.from("Sample certificate"))).toBe(
      false,
    );
    const login = async () =>
      request(app)
        .post("/api/auth/login")
        .send(await loginProof(credentials));
    expect((await login()).status).toBe(403);
    const review = (access: string, verificationStatus: string) =>
      request(app)
        .patch("/api/physiotherapists/" + profile.id + "/verification")
        .set("Authorization", auth(access))
        .send({ verificationStatus, documentsChecked: true });
    await review(patient, "VERIFIED").expect(403);
    await review(therapist, "VERIFIED").expect(403);
    const admin = await person("PLATFORM_ADMIN", "reviewer");
    const queue = await request(app)
      .get("/api/physiotherapists")
      .query({ verificationStatus: "PENDING", name: "Test applicant" })
      .set("Authorization", auth(admin.token))
      .expect(200);
    expect(queue.body.physiotherapists).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: profile.id,
          licenseNumber: run,
          _count: {
            services: 0,
            serviceAreas: 0,
            availabilitySlots: 0,
          },
        }),
      ]),
    );
    expect(JSON.stringify(queue.body)).not.toContain("passwordHash");
    expect(JSON.stringify(queue.body)).not.toContain(registration.data);
    const docs = (token: string) =>
      request(app)
        .get("/api/physiotherapists/" + profile.id + "/documents")
        .set("Authorization", auth(token));
    await docs(patient).expect(403);
    await docs(therapist).expect(403);
    const files = await docs(admin.token).expect(200);
    expect(files.headers["cache-control"]).toContain("no-store");
    expect(files.body.documents).toEqual([
      { ...registration, kind: "REGISTRATION" },
    ]);
    await request(app)
      .patch("/api/physiotherapists/" + profile.id + "/verification")
      .set("Authorization", auth(admin.token))
      .send({ verificationStatus: "VERIFIED" })
      .expect(400);
    const result = await review(admin.token, "VERIFIED").expect(200);
    expect(result.body.physiotherapist.user.accountStatus).toBe("ACTIVE");
    await request(app)
      .patch("/api/physiotherapists/" + profile.id + "/verification")
      .set("Authorization", auth(admin.token))
      .send({
        verificationStatus: "REJECTED",
        reviewedAt: profile.updatedAt.toISOString(),
      })
      .expect(409);
    await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials, "PATIENT"))
      .expect(403)
      .expect(({ body }) => {
        expect(body.error.code).toBe("ROLE_MISMATCH");
        expect(body).not.toHaveProperty("refreshToken");
      });
    const approved = await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials, "PHYSIOTHERAPIST"))
      .expect(200);
    const myProfile = () =>
      request(app)
        .get("/api/physiotherapists/me")
        .set("Authorization", auth(approved.body.accessToken));
    await myProfile().expect(200);
    await review(admin.token, "REJECTED").expect(200);
    await myProfile().expect(403);
    expect((await login()).status).toBe(403);
    await sessionPost(approved)
      .expect(401);
    await db.user.update({
      where: { id: user.id },
      data: { accountStatus: "SUSPENDED" },
    });
    await review(admin.token, "VERIFIED").expect(409);
    expect(
      await db.physiotherapist.findUniqueOrThrow({ where: { id: profile.id } }),
    ).toMatchObject({ verificationStatus: "REJECTED" });
  });
  it("lets an existing pending clinician attach a missing certificate once without a login session", async () => {
    const credentials = {
      email: run + "old@example.test",
      password: randomUUID(),
    };
    const user = await db.user.create({
      data: {
        email: credentials.email,
        name: "Pending",
        passwordHash: await (
          await import("bcryptjs")
        ).default.hash(credentials.password, 4),
        role: "PHYSIOTHERAPIST",
        accountStatus: "PENDING_VERIFICATION",
        physiotherapist: {
          create: {
            displayName: "Pending",
            licenseNumber: run + "old",
            institution: "Test",
            qualification: "BPT",
          },
        },
      },
      include: { physiotherapist: true },
    });
    users.push(user.id);
    const admin = await person("PLATFORM_ADMIN", "oldReview");
    const id = user.physiotherapist!.id;
    const review = () =>
      request(app)
        .patch("/api/physiotherapists/" + id + "/verification")
        .set("Authorization", auth(admin.token))
        .send({ verificationStatus: "VERIFIED", documentsChecked: true });
    await review().expect(400);
    const upload = (password: string, emailCode: string) =>
      request(app)
        .post("/api/auth/pending-documents")
        .send({
          ...credentials,
          password,
          emailCode,
          documents: { registration: { mime: "image/jpeg", data: "/9j/4AAQ" } },
        });
    const uploadCode = await requestCode(credentials.email, "documents");
    await upload("wrong", uploadCode).expect(401);
    const result = await upload(credentials.password, uploadCode).expect(201);
    expect(result.body).not.toHaveProperty("accessToken");
    await upload(credentials.password, uploadCode).expect(400);
    await upload(
      credentials.password,
      await requestCode(credentials.email, "documents"),
    ).expect(409);
    await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials))
      .expect(403);
  });
  it("accepts a roll number and academic result for review, not for practice", async () => {
    const credentials = {
      email: run + "graduate@example.test",
      password: randomUUID(),
    };
    const doc = {
      mime: "application/pdf",
      data: Buffer.from("%PDF-1.4\nTest result").toString("base64"),
    };
    const professional = {
      qualification: "BPT",
      institution: "Test university",
      rollNumber: "BPT-TEST-002",
      documents: { qualification: doc },
    };
    const emailCode = await codeFor(credentials.email);
    const apply = (data: object) =>
      request(app)
        .post("/api/auth/register")
        .send({
          ...credentials,
          emailCode,
          name: "Graduate",
          role: "PHYSIOTHERAPIST",
          professional: data,
        });
    await apply({ ...professional, rollNumber: undefined }).expect(400);
    await apply({ ...professional, documents: {} }).expect(400);
    await apply({ ...professional, licenseNumber: "BPT-TEST-002" }).expect(400);
    const signup = await apply(professional).expect(201);
    const user = signup.body.user;
    users.push(user.id);
    expect(user.accountStatus).toBe("PENDING_VERIFICATION");
    expect(signup.body).not.toHaveProperty("accessToken");
    const id = user.physiotherapist.id;
    const profile = await db.physiotherapist.findUniqueOrThrow({
      where: { id },
    });
    expect(profile.licenseNumber).toBeNull();
    const result = await db.professionalDocument.findFirstOrThrow({
      where: { physiotherapistId: id },
    });
    expect(
      result.encryptedRollNumber?.includes(
        Buffer.from(professional.rollNumber),
      ),
    ).toBe(false);
    const admin = await person("PLATFORM_ADMIN", "gradAdmin");
    const path = "/api/physiotherapists/" + id;
    const docs = () =>
      request(app)
        .get(path + "/documents")
        .set("Authorization", auth(admin.token));
    const review = () =>
      request(app)
        .patch(path + "/verification")
        .set("Authorization", auth(admin.token))
        .send({ verificationStatus: "VERIFIED", documentsChecked: true });
    const queue = await request(app)
      .get("/api/physiotherapists?name=Graduate")
      .set("Authorization", auth(admin.token))
      .expect(200);
    expect(JSON.stringify(queue.body)).not.toContain(professional.rollNumber);
    expect((await docs().expect(200)).body.documents[0]).toMatchObject({
      kind: "QUALIFICATION",
      rollNumber: professional.rollNumber,
      ...doc,
    });
    await review().expect(400);
    await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials))
      .expect(403);
    const academic = await request(app)
      .post(path + "/academic-review")
      .set("Authorization", auth(admin.token))
      .send({
        source: "REGISTRAR",
        reviewedAt: profile.updatedAt.toISOString(),
        passingYear: 2023,
        confirmed: true,
      })
      .expect(201);
    expect(academic.body.review.source).toBe("REGISTRAR");
    await review().expect(400);
    const denied = await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials))
      .expect(403);
    expect(denied.body.error.message).toContain("academic record is approved");
    expect(denied.body).not.toHaveProperty("accessToken");
    expect(
      await db.academicRecord.findUniqueOrThrow({
        where: { physiotherapistId: id },
      }),
    ).toMatchObject({
      reviewerId: admin.id,
      encryptedRollNumber: null,
      passingYear: 2023,
    });
    const uploadCode = await requestCode(credentials.email, "documents");
    const submit = (number?: string, emailCode = uploadCode) =>
      request(app)
        .post("/api/auth/pending-documents")
        .send({
          ...credentials,
          emailCode,
          licenseNumber: number,
          documents: { registration: doc },
        });
    await submit().expect(400);
    await submit(run + "-PRO").expect(201);
    await submit(
      run + "-PRO",
      await requestCode(credentials.email, "documents"),
    ).expect(409);
    expect((await docs().expect(200)).body.documents).toHaveLength(2);
    await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials))
      .expect(403);
    await review().expect(200);
    await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials))
      .expect(200);
  });
  it("reviews a roll-only application once without enabling practice or leaking the roll number", async () => {
    const credentials = {
      email: run + "rollonly@example.test",
      password: randomUUID(),
    };
    const rollNumber = "TEST-" + run;
    const submitted = await request(app)
      .post("/api/auth/register")
      .send({
        ...credentials,
        emailCode: await codeFor(credentials.email),
        name: "Roll Only",
        role: "PHYSIOTHERAPIST",
        professional: {
          qualification: "BPT",
          institution: "Test university",
          rollNumber,
          graduationYear: 2024,
          documents: {},
        },
      })
      .expect(201);
    const user = submitted.body.user;
    users.push(user.id);
    expect(submitted.body).not.toHaveProperty("accessToken");
    const id = user.physiotherapist.id;
    const path = "/api/physiotherapists/" + id;
    const admin = await person("PLATFORM_ADMIN", "rollReviewer");
    const initial = await db.physiotherapist.findUniqueOrThrow({
      where: { id },
      include: { academicRecord: true },
    });
    expect(
      initial.academicRecord?.encryptedRollNumber?.includes(
        Buffer.from(rollNumber),
      ),
    ).toBe(false);
    const check = {
      source: "UNIVERSITY_PORTAL",
      passingYear: 2024,
      reviewedAt: initial.updatedAt.toISOString(),
      confirmed: true,
    };
    const decide = (token: string, body: object = check, url = path) =>
      request(app)
        .post(url + "/academic-review")
        .set("Authorization", auth(token))
        .send(body);
    const docs = (token: string) =>
      request(app)
        .get(path + "/documents")
        .set("Authorization", auth(token));
    await docs(patient).expect(403);
    await docs(therapist).expect(403);
    expect((await docs(admin.token).expect(200)).body).toEqual({
      documents: [],
      rollNumber,
    });
    await decide(therapist).expect(403);
    await decide(patient).expect(403);
    await decide(admin.token, { ...check, confirmed: false }).expect(400);
    await decide(admin.token, { ...check, source: "SCREENSHOT" }).expect(400);
    await decide(admin.token, { ...check, passingYear: 2023 }).expect(400);
    await decide(admin.token, {
      ...check,
      verificationStatus: "VERIFIED",
    }).expect(400);
    await decide(admin.token, {
      ...check,
      reviewedAt: new Date(0).toISOString(),
    }).expect(409);
    const noRoll = await db.physiotherapist.findUniqueOrThrow({
      where: { id: provider },
    });
    await decide(
      admin.token,
      { ...check, reviewedAt: noRoll.updatedAt.toISOString() },
      "/api/physiotherapists/" + provider,
    ).expect(400);
    const results = await Promise.all([
      decide(admin.token),
      decide(admin.token),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const after = await db.physiotherapist.findUniqueOrThrow({
      where: { id },
      include: { academicRecord: true, user: true },
    });
    expect(after).toMatchObject({
      verificationStatus: "PENDING",
      verifiedAt: null,
      licenseNumber: null,
      user: { accountStatus: "PENDING_VERIFICATION" },
      academicRecord: {
        reviewerId: admin.id,
        source: "UNIVERSITY_PORTAL",
        passingYear: 2024,
      },
    });
    expect(await db.refreshToken.count({ where: { userId: user.id } })).toBe(0);
    const queue = await request(app)
      .get("/api/physiotherapists?name=Roll%20Only")
      .set("Authorization", auth(admin.token))
      .expect(200);
    expect(JSON.stringify(queue.body)).not.toContain(rollNumber);
    expect(queue.body.physiotherapists[0].academicRecord).toMatchObject({
      reviewer: { name: "rollReviewer" },
      passingYear: 2024,
    });
    expect(queue.body.physiotherapists[0].academicRecord).not.toHaveProperty(
      "encryptedRollNumber",
    );
    await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials))
      .expect(403);
    await request(app)
      .patch(path + "/verification")
      .set("Authorization", auth(admin.token))
      .send({ verificationStatus: "VERIFIED", documentsChecked: true })
      .expect(400);
    await book(patient, randomUUID(), "09:00", id).expect(400);
  });
  it("keeps care and staff sign-in and refresh sessions separate", async () => {
    const credentials = {
      email: run + "stafflogin@example.test",
      password: randomUUID(),
    };
    const admin = await db.user.create({
      data: {
        email: credentials.email,
        name: "Staff login",
        passwordHash: await (
          await import("bcryptjs")
        ).default.hash(credentials.password, 4),
        role: "PLATFORM_ADMIN",
        accountStatus: "ACTIVE",
      },
    });
    users.push(admin.id);
    const login = (portal: string) =>
      request(app)
        .post("/api/auth/" + portal + "login")
        .send(credentials);
    await login("").expect(400);
    await login("staff/").expect(400);
    const startStaff = (password: string) => request(app)
      .post("/api/auth/staff/email-code").send({ ...credentials, password });
    await startStaff("incorrect").expect(401);
    expect(localCodes.has(credentials.email)).toBe(false);
    const challenge = await startStaff(credentials.password).expect(202);
    expect(challenge.headers["set-cookie"]).toBeUndefined();
    expect(challenge.body.accessToken).toBeUndefined();
    const code = localCodes.get(credentials.email)!;
    const verify = (emailCode: string) => request(app).post("/api/auth/staff/login")
      .send({ ...credentials, emailCode });
    await verify(code === "000000" ? "123456" : "000000").expect(400);
    const staff = await verify(code).expect(200);
    await verify(code).expect(400);
    expect(staff.body.refreshToken).toBeUndefined();
    await sessionPost(staff).expect(401);
    await sessionPost(staff, "staff/refresh").expect(200);
    const care = {
      email: run + "carelogin@example.test",
      password: randomUUID(),
    };
    const patientLogin = await request(app)
      .post("/api/auth/register")
      .send({
        ...care,
        emailCode: await codeFor(care.email),
        name: "Care login",
        role: "PATIENT",
      })
      .expect(201);
    users.push(patientLogin.body.user.id);
    await request(app).post("/api/auth/staff/email-code").send(care).expect(401);
    await sessionPost(patientLogin, "staff/refresh").expect(401);
    await sessionPost(patientLogin).expect(200);
  });
  it("only allows active platform admins to see aggregate totals and applications", async () => {
    const admin = await person("PLATFORM_ADMIN", "owner");
    const overview = (token: string) =>
      request(app).get("/api/admin/overview").set("Authorization", auth(token));
    await request(app).get("/api/admin/overview").expect(401);
    await overview(patient).expect(403);
    await overview(therapist).expect(403);
    const result = await overview(admin.token).expect(200);
    expect(Object.keys(result.body).sort()).toEqual([
      "bookings",
      "calls",
      "patients",
      "pending",
      "rejected",
      "services",
      "verified",
    ]);
    expect(result.body.verified).toBeGreaterThanOrEqual(2);
    await db.user.update({
      where: { id: admin.id },
      data: { accountStatus: "SUSPENDED" },
    });
    await overview(admin.token).expect(403);
    await request(app)
      .get("/api/physiotherapists")
      .set("Authorization", auth(admin.token))
      .expect(403);
  });
  it("does not approve an incomplete registration", async () => {
    const admin = await person("PLATFORM_ADMIN", "incompleteReviewer");
    const applicant = await person("PHYSIOTHERAPIST", "incomplete");
    const profile = await db.physiotherapist.create({
      data: {
        displayName: "Incomplete",
        userId: applicant.id,
        verificationStatus: "PENDING",
      },
    });
    await request(app)
      .patch("/api/physiotherapists/" + profile.id + "/verification")
      .set("Authorization", auth(admin.token))
      .send({ verificationStatus: "VERIFIED" })
      .expect(400);
  });
  it("keeps schedule information read-only and denies non-admins", async () => {
    const admin = await person("PLATFORM_ADMIN", "scheduleViewer");
    for (const route of [
      "bookings",
      "slots",
      "providers",
      "calls",
      "treatments",
      "work",
      "diagnose",
    ]) {
      const path = "/api/admin/" + route;
      await request(app).get(path).expect(401);
      await request(app)
        .get(path)
        .set("Authorization", auth(patient))
        .expect(403);
      await request(app)
        .get(path)
        .set("Authorization", auth(therapist))
        .expect(403);
      await request(app)
        .post(path)
        .set("Authorization", auth(admin.token))
        .expect(404);
    }
    await request(app)
      .get("/api/admin/bookings?patientId=" + patientId)
      .set("Authorization", auth(admin.token))
      .expect(400);
    await request(app)
      .get("/api/admin/slots")
      .query({ provider, date: "2026-02-30" })
      .set("Authorization", auth(admin.token))
      .expect(400);
    const list = await request(app)
      .get("/api/admin/providers?name=one")
      .set("Authorization", auth(admin.token))
      .expect(200);
    expect(list.body.items).toContainEqual({
      id: provider,
      displayName: "one",
    });
    const catalog = await request(app)
      .get("/api/admin/treatments")
      .set("Authorization", auth(admin.token))
      .expect(200);
    expect(catalog.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: serviceId,
          _count: { physiotherapists: 2 },
        }),
      ]),
    );
    const call = await db.introCall.create({
      data: {
        patientId,
        serviceId,
        physiotherapistId: provider,
        preferredAt: new Date(start),
        phone: "9999900012",
      },
    });
    try {
      const result = await request(app)
        .get("/api/admin/calls")
        .set("Authorization", auth(admin.token))
        .expect(200);
      const row = result.body.items.find(
        (item: { id: string }) => item.id === call.id,
      );
      expect(row).toBeDefined();
      expect(row).not.toHaveProperty("patient");
      expect(row).not.toHaveProperty("phone");
    } finally {
      await db.introCall.delete({ where: { id: call.id } });
    }
  });
  it("calculates Indian working hours, partial leave and booked time without leaking patient data", async () => {
    const admin = await person("PLATFORM_ADMIN", "slotViewer");
    const get = (path: string, who = provider) =>
      request(app)
        .get("/api/admin/" + path)
        .query({ provider: who, date: day })
        .set("Authorization", auth(admin.token))
        .expect(200);
    const leave = await get("slots", otherProvider);
    expect(leave.body.home).toEqual([]);
    expect(leave.body.blocks).toEqual([{ startTime: null, endTime: null }]);
    const booking = await db.booking.create({
      data: {
        patientId,
        serviceId,
        physiotherapistId: provider,
        visitType: "HOME_VISIT",
        patientAddressId: addressId,
        scheduledStart: new Date(day + "T10:00:00+05:30"),
        scheduledEnd: new Date(day + "T10:45:00+05:30"),
        durationMinutes: 45,
        status: "ACCEPTED",
        patientNotes: "private note",
        bookingNotes: "private booking note",
        statusHistory: {
          create: { toStatus: "ACCEPTED", note: "private history" },
        },
      },
    });
    const pause = await db.availabilityException.create({
      data: {
        physiotherapistId: provider,
        type: "BLOCKED",
        date: new Date(date),
        startTime: "11:15",
        endTime: "11:30",
        reason: "private reason",
      },
    });
    try {
      const visits = await get("bookings");
      expect(visits.headers["cache-control"]).toContain("no-store");
      expect(visits.body.items).toHaveLength(1);
      expect(visits.body.items[0]).toMatchObject({
        id: booking.id,
        status: "ACCEPTED",
      });
      const check = (when: string, locality = "Nagwa") =>
        request(app)
          .get("/api/admin/diagnose")
          .query({
            provider,
            service: serviceId,
            locality,
            start: new Date(day + "T" + when + ":00+05:30").toISOString(),
          })
          .set("Authorization", auth(admin.token))
          .expect(200);
      expect((await check("09:00")).body).toMatchObject({
        addressCheck: true,
        reasons: [],
      });
      expect((await check("10:00")).body.reasons.join()).toContain("overlaps");
      expect((await check("11:00")).body.reasons.join()).toContain("blocked");
      expect((await check("09:00", "Other")).body.reasons.join()).toContain(
        "outside",
      );
      const hours = await get("slots");
      expect(hours.body.home).toEqual(["09:00", "09:15"]);
      expect(hours.body.clinic).toEqual([]);
      expect(hours.body.reserved).toHaveLength(1);
      const json = JSON.stringify([visits.body, hours.body]);
      for (const value of [
        "private",
        patientId,
        addressId,
        "patientNotes",
        "patientAddress",
        "sessionNotes",
        "bookingNotes",
        "latitude",
        "phone",
      ]) {
        expect(json).not.toContain(value);
      }
      await db.booking.update({
        where: { id: booking.id },
        data: { status: "CANCELLED" },
      });
      expect((await get("slots")).body.home).toContain("10:00");
    } finally {
      await db.availabilityException.delete({ where: { id: pause.id } });
      await db.booking.delete({ where: { id: booking.id } });
    }
  });
  it("restores a patient session once and rejects old and logged-out refresh tokens", async () => {
    const signup = await request(app)
      .post("/api/auth/register")
      .send({
        name: "Session Test",
        email: run + "session@example.test",
        emailCode: await codeFor(run + "session@example.test"),
        password: randomUUID(),
        role: "PATIENT",
      })
      .expect(201);
    users.push(signup.body.user.id);
    expect(signup.body.refreshToken).toBeUndefined();
    const header = signup.headers["set-cookie"][0];
    for (const flag of ["HttpOnly","Secure","SameSite=Strict","Path=/api/auth/session/" + signup.body.sessionId]) {
      expect(header).toContain(flag);
    }
    const path = "/api/auth/session/" + signup.body.sessionId + "/refresh";
    await request(app).post(path).send({}).expect(401);
    await request(app).post("/api/auth/session/" + randomUUID() + "/refresh").set("Cookie",cookie(signup)).send({}).expect(401);
    await request(app).post(path).set("Cookie", cookie(signup)).set("Origin", "https://other.example").send({}).expect(403);
    await request(app).post(path).set("Cookie", cookie(signup)).set("Sec-Fetch-Site", "cross-site").send({}).expect(403);
    await request(app).post(path).send({ refreshToken: "legacy" }).expect(400);
    const results = await Promise.all([sessionPost(signup), sessionPost(signup)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    const rotated = results.find((r) => r.status === 200)!;
    expect(rotated.body.refreshToken).toBeUndefined();
    expect(rotated.body.sessionId).toBe(signup.body.sessionId);
    expect(cookie(rotated)).not.toBe(cookie(signup));
    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", auth(rotated.body.accessToken))
      .expect(200);
    expect(me.body.user).toMatchObject({
      id: signup.body.user.id,
      role: "PATIENT",
    });
    await sessionPost(signup).expect(401);
    const signedOut = await sessionPost(rotated, "logout").expect(200);
    expect(signedOut.headers["set-cookie"][0]).toContain("Expires=Thu, 01 Jan 1970");
    await sessionPost(rotated).expect(401);
    await request(app).get("/api/auth/me").set("Authorization", auth(rotated.body.accessToken)).expect(403);
  });
  it("allows a new patient to save their address and find a provider using the public catalog", async () => {
    const password = randomUUID();
    const signup = await request(app)
      .post("/api/auth/register")
      .send({
        name: "New Patient",
        email: run + "new@example.test",
        emailCode: await codeFor(run + "new@example.test"),
        password,
        role: "PATIENT",
      });
    expect(signup.status).toBe(201);
    users.push(signup.body.user.id);
    const credentials = { email: run + "new@example.test", password };
    await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials, "PHYSIOTHERAPIST"))
      .expect(403);
    const login = await request(app)
      .post("/api/auth/login")
      .send(await loginProof(credentials, "PATIENT"))
      .expect(200);
    const token = login.body.accessToken;
    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", auth(token));
    const path = "/api/patients/" + me.body.user.patient.id;
    const saved = await request(app)
      .post(path + "/addresses")
      .set("Authorization", auth(token))
      .send({
        label: "Home",
        addressLine1: "Test apartment",
        locality: "Nagwa",
        city: "Varanasi",
        state: "Uttar Pradesh",
        postalCode: "221005",
      });
    expect(saved.status).toBe(201);
    const profile = await request(app)
      .get(path)
      .set("Authorization", auth(token));
    expect(saved.body.address.homeVisitSupported).toBe(true);
    expect(profile.body.patient.addresses[0].homeVisitSupported).toBe(true);
    expect(profile.body.patient.addresses[0].id).toBe(saved.body.address.id);
    const catalog = await request(app).get(
      "/api/services?visitType=HOME_VISIT&isActive=true&limit=100",
    );
    expect(catalog.status).toBe(200);
    expect(catalog.body.services).toContainEqual(
      expect.objectContaining({ id: serviceId }),
    );
    const result = await search(token, start, saved.body.address.id);
    expect(result.body.providers).toEqual([
      { id: provider, displayName: "one" },
    ]);
    const address = saved.body.address.id;
    const endpoint = path + "/addresses/" + address;
    await request(app)
      .post(endpoint + "/default")
      .set("Authorization", auth(token))
      .expect(200);
    await request(app)
      .patch(endpoint)
      .set("Authorization", auth(token))
      .send({ addressLine1: "Updated flat" })
      .expect(200);
    const created = await book(token, randomUUID(), "09:00", provider, address);
    expect(created.status).toBe(201);
    const bookingId = created.body.booking.id;
    const myVisits = await request(app)
      .get("/api/home-visits/me")
      .set("Authorization", auth(token))
      .expect(200);
    expect(myVisits.body.homeVisits[0]).toMatchObject({
      bookingId,
      status: "ASSIGNED",
      booking: { patientAddress: { addressLine1: "Updated flat" } },
    });
    await request(app)
      .patch(endpoint)
      .set("Authorization", auth(token))
      .send({ addressLine1: "Different home" })
      .expect(409);
    await request(app)
      .delete(endpoint)
      .set("Authorization", auth(token))
      .expect(409);
    await request(app)
      .delete(endpoint)
      .set("Authorization", auth(other))
      .expect(403);
    await request(app)
      .patch("/api/home-visits/" + bookingId + "/cancel")
      .set("Authorization", auth(token))
      .send({})
      .expect(200);
    await request(app)
      .delete(endpoint)
      .set("Authorization", auth(token))
      .expect(200);
  });
  it("issues trip-specific grants and stores at most one checkpoint every 20 seconds", async () => {
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = {
      ...pair.privateKey.export({ format: "jwk" }),
      kid: randomUUID(),
    };
    vi.stubEnv("VEDAPI_TRACKING_MODE", "broadcast");
    vi.stubEnv("SUPABASE_URL", "https://test-project.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test_only");
    vi.stubEnv("SUPABASE_SIGNING_JWK", JSON.stringify(jwk));
    try {
      const created = await book(patient, randomUUID(), "11:00");
      expect(created.status).toBe(201);
      const id = created.body.booking.id;
      const path = "/api/tracking/" + id;
      const step = (action: string) =>
        request(app)
          .patch("/api/home-visits/" + id + "/" + action)
          .set("Authorization", auth(therapist))
          .send({})
          .expect(200);
      const read = (t: string) =>
        request(app).get(path).set("Authorization", auth(t));
      const point = {
        latitude: 25.28,
        longitude: 82.99,
        accuracy: 10,
        capturedAt: Date.now(),
      };
      const checkpoint = (t: string) =>
        request(app)
          .post(path + "/checkpoint")
          .set("Authorization", auth(t))
          .send(point);
      await step("accept");
      expect((await read(patient)).body.realtime).toBeUndefined();
      await step("on-the-way");
      await read(other).expect(404);
      await read(otherTherapist).expect(404);
      const sender = (await read(therapist).expect(200)).body.realtime;
      const receiver = (await read(patient).expect(200)).body.realtime;
      expect(sender.topic).toBe("vedapi:trip:" + id);
      expect(sender.topic).toBe(receiver.topic);
      expect(sender.sender).toBe(true);
      expect(receiver.sender).toBe(false);
      expect(JSON.stringify(sender)).not.toContain(jwk.d!);
      const verify = (token: string) =>
        jwt.verify(token, pair.publicKey, {
          algorithms: ["ES256"],
          audience: "authenticated",
        }) as jwt.JwtPayload;
      const send = verify(sender.token),
        receive = verify(receiver.token);
      expect(send.vedapi_access).toBe("send");
      expect(receive.vedapi_access).toBe("receive");
      expect(send.exp! - send.iat!).toBe(60);
      await checkPolicies(db, send, receive, receiver.topic);
      await checkpoint(patient).expect(403);
      await checkpoint(otherTherapist).expect(404);
      await request(app)
        .post(path)
        .set("Authorization", auth(therapist))
        .send(point)
        .expect(409);
      const writes = await Promise.all([
        checkpoint(therapist),
        checkpoint(therapist),
        checkpoint(therapist),
      ]);
      expect(writes.map((r) => r.status).sort()).toEqual([201, 204, 204]);
      const where = { bookingId: id };
      expect(await db.tripCheckpoint.count({ where })).toBe(1);
      expect((await read(patient)).body.point).toBeNull();
      await db.tripCheckpoint.updateMany({
        where,
        data: { recordedAt: new Date(Date.now() - 21000) },
      });
      point.capturedAt = Date.now();
      await checkpoint(therapist).expect(201);
      await step("arrived");
      await checkpoint(therapist).expect(409);
      const closed = (await read(patient)).body;
      expect(closed.active).toBe(false);
      expect(closed.realtime).toBeUndefined();
      expect(closed.target).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each(["ACCEPTED", "ON_THE_WAY", "ARRIVED"] as const)(
    "requires a due visit and explicit confirmation for no-show from %s",
    async (from) => {
      const created = await book(patient, randomUUID(), "09:00").expect(201);
      const id = created.body.booking.id;
      const change = (action: string, token = therapist, body: object = { confirmNoShow: true }) =>
        request(app)
          .patch("/api/home-visits/" + id + "/" + action)
          .set("Authorization", auth(token))
          .send(body);
      const tracking = "/api/tracking/" + id;
      const read = () => request(app).get(tracking).set("Authorization", auth(patient));
      const push = () => request(app).post(tracking).set("Authorization", auth(therapist))
        .send({ latitude: 25.28, longitude: 82.99, accuracy: 10, capturedAt: Date.now() });
      try {
        await change("no-show").expect(400);
        await change("accept").expect(200);
        if (from !== "ACCEPTED") await change("on-the-way").expect(200);
        if (from === "ARRIVED") await change("arrived").expect(200);
        await change("no-show").expect(400);
        const past = new Date(Date.now() - 60_000);
        await db.booking.update({
          where: { id },
          data: { scheduledStart: past, scheduledEnd: new Date(+past + 45 * 60_000) },
        });
        await change("no-show", patient).expect(403);
        await change("no-show", otherTherapist).expect(403);
        await change("no-show", therapist, {}).expect(400);
        await change("no-show", therapist, { confirmNoShow: false }).expect(400);
        if (from === "ON_THE_WAY") {
          await push().expect(204);
          expect((await read().expect(200)).body.point).not.toBeNull();
        }
        await change("no-show").expect(200);
        await change("no-show").expect(400);
        await change("start").expect(400);
        await push().expect(409);
        expect((await read().expect(200)).body).toMatchObject({
          status: "NO_SHOW", active: false, point: null, target: null,
        });
        const stored = await db.homeVisit.findUniqueOrThrow({
          where: { bookingId: id },
          include: { booking: { include: { statusHistory: true } }, statusHistory: true },
        });
        expect(stored.status).toBe("NO_SHOW");
        expect(stored.booking.status).toBe("NO_SHOW");
        expect(stored.sessionStartAt).toBeNull();
        if (from !== "ARRIVED") expect(stored.arrivedAt).toBeNull();
        expect(stored.statusHistory.filter((h) => h.toStatus === "NO_SHOW")).toMatchObject([
          { fromStatus: from },
        ]);
        expect(stored.booking.statusHistory.filter((h) => h.toStatus === "NO_SHOW")).toMatchObject([
          { fromStatus: "CONFIRMED" },
        ]);
      } finally {
        await db.booking.delete({ where: { id } });
      }
    },
  );
  it("rebooks a past home visit atomically, checks ownership and deduplicates retries", async () => {
    const past = new Date(Date.now() - 86400000);
    const details = {
      patientId, serviceId, physiotherapistId: provider, patientAddressId: addressId,
      visitType: "HOME_VISIT" as const, durationMinutes: 45,
    };
    const original = await db.booking.create({
      data: {
        ...details, status: "COMPLETED", scheduledStart: past,
        scheduledEnd: new Date(+past + 45 * 60000),
      },
    });
    const slots = Array.from({ length: 20 }, (_, i) => ({
      date: new Date(+new Date(date) + (60 + i * 2) * 86400000).toISOString().slice(0, 10),
      startTime: "09:00",
    }));
    const busy = new Date(slots[2].date + "T09:00:00+05:30");
    await db.booking.create({
      data: {
        ...details, status: "CONFIRMED", scheduledStart: busy,
        scheduledEnd: new Date(+busy + 45 * 60000),
      },
    });
    const path = "/api/bookings/" + original.id + "/rebook";
    const key = randomUUID();
    const send = (token: string, suffix = "", requestKey: string = key) =>
      request(app).post(path + suffix).set("Authorization", auth(token))
        .set("Idempotency-Key", requestKey).send({ slots });
    const where = { serviceId, scheduledStart: { gte: new Date(slots[0].date) } };
    try {
      await send(other, "/availability").expect(404);
      await send(other).expect(404);
      await send(therapist).expect(403);
      await send(patient, "", "bad-key").expect(400);
      const preview = await send(patient, "/availability").expect(200);
      expect(preview.body.availability[2].available).toBe(false);
      expect(preview.body.availability[2].availableTimes).toContain("10:00");
      await send(patient).expect(409);
      expect(await db.booking.count({ where })).toBe(1);
      slots[2].startTime = "10:00";
      const created = await send(patient).expect(201);
      expect(created.body.bookingIds).toHaveLength(20);
      expect((await send(patient).expect(201)).body).toEqual(created.body);
      await send(patient, "", randomUUID()).expect(409);
      const rows = await db.booking.findMany({
        where: { id: { in: created.body.bookingIds } },
        include: { homeVisit: true }, orderBy: { scheduledStart: "asc" },
      });
      expect(rows).toHaveLength(20);
      expect(rows[2].scheduledStart).toEqual(new Date(slots[2].date + "T10:00:00+05:30"));
      for (const row of rows) {
        expect(row).toMatchObject({ ...details, status: "ACCEPTED", homeVisit: { status: "ASSIGNED" } });
      }
      expect(await db.booking.count({ where })).toBe(21);
    } finally {
      await db.booking.deleteMany({ where });
      await db.booking.delete({ where: { id: original.id } });
    }
  });
  it("isolates a holiday to one rebooked date and lets only admin replace the assigned clinician", async () => {
    const admin = await person("PLATFORM_ADMIN", "holiday-admin");
    const dayOff = new Date(+new Date(date) + 45 * 86400000).toISOString().slice(0,10);
    const slots = [0,1,2].map(i=>({
      date:new Date(+new Date(dayOff) + (i-1)*86400000).toISOString().slice(0,10),
      startTime:"09:00",
    }));
    const past = new Date(Date.now() - 86400000);
    const original = await db.booking.create({ data: {
      patientId, serviceId, physiotherapistId:provider, patientAddressId:addressId,
      visitType:"HOME_VISIT", status:"COMPLETED", durationMinutes:45,
      scheduledStart:past, scheduledEnd:new Date(+past+45*60000),
    }});
    const path="/api/availability/holidays";
    const alerts="/api/admin/holidays";
    const patientPath="/api/bookings/holidays";
    const get=(url:string,token:string)=>request(app).get(url).set("Authorization",auth(token));
    const mark=(token:string,day=dayOff)=>request(app).post(path).set("Authorization",auth(token)).send({date:day});
    const plan=(suffix="")=>request(app).post("/api/bookings/"+original.id+"/rebook"+suffix)
      .set("Authorization",auth(patient)).set("Idempotency-Key",randomUUID()).send({slots});
    let ids:string[]=[];
    try {
      ids = (await plan().expect(201)).body.bookingIds;
      const visit=ids[1];
      const change=(action:string,token=therapist)=>request(app).patch("/api/home-visits/"+visit+"/"+action)
        .set("Authorization",auth(token)).send({});
      await change("accept").expect(200);
      await mark(patient).expect(403);
      await mark(therapist,"2020-01-01").expect(400);
      const dayInfo=(await mark(therapist).expect(201)).body;
      expect(dayInfo.visits).toBe(1);
      expect((await mark(therapist).expect(201)).body.id).toBe(dayInfo.id);
      expect((await get(path,therapist).expect(200)).body.holidays).toContainEqual({id:dayInfo.id,date:dayOff});
      await request(app).delete(path+"/"+dayInfo.id).set("Authorization",auth(otherTherapist)).expect(404);
      await change("start").expect(409);
      await change("on-the-way").expect(409);
      await get(alerts,patient).expect(403);
      await get(patientPath,therapist).expect(403);
      expect((await get(patientPath,patient).expect(200)).body.bookingIds).toEqual([visit]);
      expect((await get(patientPath,other).expect(200)).body.bookingIds).toEqual([]);
      const list=(await get(alerts,admin.token).expect(200)).body.holidays;
      expect(list.find((d:{id:string})=>d.id===dayInfo.id).visits).toMatchObject([{id:visit,canReplace:true}]);
      const replacement=alerts+"/"+dayInfo.id+"/visits/"+visit;
      const assign=(token:string,providerId=otherProvider)=>request(app).post(replacement)
        .set("Authorization",auth(token)).send({providerId});
      await assign(therapist).expect(403);
      await assign(admin.token,provider).expect(409);
      expect((await get(replacement,admin.token).expect(200)).body.providers).toEqual([{id:otherProvider,displayName:"two"}]);
      const second=(await mark(otherTherapist).expect(201)).body;
      await assign(admin.token).expect(409);
      await request(app).delete(path+"/"+second.id).set("Authorization",auth(otherTherapist)).expect(204);
      await assign(admin.token).expect(200);
      await assign(admin.token).expect(409);
      await change("accept").expect(403);
      expect((await get(patientPath,patient).expect(200)).body.bookingIds).toEqual([]);
      const rows=await db.booking.findMany({where:{id:{in:ids}},include:{homeVisit:true},orderBy:{scheduledStart:"asc"}});
      expect(rows.map(r=>r.physiotherapistId)).toEqual([provider,otherProvider,provider]);
      expect(rows[1]).toMatchObject({id:visit,patientId,serviceId,patientAddressId:addressId,
        status:"ACCEPTED",homeVisit:{status:"ASSIGNED",acceptedAt:null}});
      expect(rows[1].scheduledStart).toEqual(new Date(dayOff+"T09:00:00+05:30"));
      await change("accept",otherTherapist).expect(200);
      await change("start",otherTherapist).expect(200);
      await mark(otherTherapist).expect(409);
      const result=(await plan("/availability").expect(200)).body;
      expect(result.availability[1].availableTimes).toEqual([]);
      await request(app).delete(path+"/"+dayInfo.id).set("Authorization",auth(therapist)).expect(204);
      const reopened = (await plan("/availability").expect(200)).body.availability[1];
      // The replacement still holds 09:00 for this patient, not the rest of the day.
      expect(reopened.available).toBe(false);
      expect(reopened.availableTimes).not.toContain("09:00");
      expect(reopened.availableTimes).toContain("10:00");
      slots[1].startTime = "10:00";
      expect((await plan("/availability").expect(200)).body.availability[1].available).toBe(true);
    } finally {
      await db.availabilityException.deleteMany({where:{date:new Date(dayOff),type:"HOLIDAY",physiotherapistId:{in:[provider,otherProvider]}}});
      await db.booking.deleteMany({where:{id:{in:[...ids,original.id]}}});
    }
  });
  it("starts a confirmed home visit without travel or arrival and records only actual transitions", async () => {
    const created = await book(patient, randomUUID(), "09:00").expect(201);
    const id = created.body.booking.id;
    const change = (action: string, token = therapist) =>
      request(app)
        .patch("/api/home-visits/" + id + "/" + action)
        .set("Authorization", auth(token))
        .send({});
    try {
      await change("start").expect(400);
      await change("accept").expect(200);
      await change("start", patient).expect(403);
      await change("start", otherTherapist).expect(403);
      await change("complete").expect(400);
      await change("start").expect(200);
      await request(app).patch("/api/home-visits/" + id + "/no-show")
        .set("Authorization", auth(therapist)).send({ confirmNoShow: true }).expect(400);
      await change("on-the-way").expect(400);
      await change("start").expect(400);
      await change("complete").expect(200);
      const stored = await db.homeVisit.findUniqueOrThrow({
        where: { bookingId: id },
        include: { booking: true, statusHistory: true },
      });
      expect(stored.status).toBe("COMPLETED");
      expect(stored.booking.status).toBe("COMPLETED");
      expect(stored.arrivedAt).toBeNull();
      expect(stored.onTheWayAt).toBeNull();
      expect(stored.sessionStartAt).toBeInstanceOf(Date);
      expect(stored.statusHistory.filter((h) => h.toStatus === "IN_SESSION")).toMatchObject([
        { fromStatus: "ACCEPTED" },
      ]);
    } finally {
      await db.booking.delete({ where: { id } });
    }
  });
  it("follows a visit through completion and shares notes only with the booked patient", async () => {
    const r = await book(patient, randomUUID(), "09:00");
    expect(r.status).toBe(201);
    const id = r.body.booking.id;
    const path = "/api/home-visits/" + id;
    for (const [action, status] of [
      ["accept", "ACCEPTED"],
      ["on-the-way", "ON_THE_WAY"],
      ["start", "IN_SESSION"],
      ["complete", "COMPLETED"],
    ]) {
      const result = await request(app)
        .patch(path + "/" + action)
        .set("Authorization", auth(therapist))
        .send({})
        .expect(200);
      expect(result.body.homeVisit.status).toBe(status);
      const tracking = "/api/tracking/" + id;
      const read = (t: string) =>
        request(app).get(tracking).set("Authorization", auth(t));
      const push = (t: string, extra: object = {}) =>
        request(app)
          .post(tracking)
          .set("Authorization", auth(t))
          .send({
            latitude: 25.28,
            longitude: 82.99,
            accuracy: 10,
            capturedAt: Date.now(),
            ...extra,
          });
      if (action === "accept") await push(therapist).expect(409);
      if (action === "on-the-way") {
        await request(app).get(tracking).expect(401);
        await read(other).expect(404);
        await push(otherTherapist).expect(404);
        await push(patient).expect(403);
        await push(therapist, { latitude: 91 }).expect(400);
        await push(therapist, { capturedAt: Date.now() - 60000 }).expect(400);
        await push(therapist).expect(204);
        const result = await read(patient).expect(200);
        expect(result.body).toMatchObject({
          active: true,
          point: { latitude: 25.28, longitude: 82.99, accuracy: 10 },
        });
        expect(result.headers["cache-control"]).toContain("no-store");
        const clock = vi
          .spyOn(Date, "now")
          .mockReturnValue(Date.now() + 46_000);
        try {
          expect((await read(patient).expect(200)).body.point).toBeNull();
        } finally {
          clock.mockRestore();
        }
        await request(app)
          .delete(tracking)
          .set("Authorization", auth(therapist))
          .expect(204);
        expect((await read(patient)).body.point).toBeNull();
        await push(therapist).expect(204);
      }
      if (action === "start") {
        expect((await read(patient)).body).toMatchObject({
          active: false,
          point: null,
          target: null,
        });
        await push(therapist).expect(409);
      }
      const list = await request(app)
        .get("/api/home-visits/me")
        .set("Authorization", auth(patient))
        .expect(200);
      expect(list.body.homeVisits[0]).toMatchObject({ bookingId: id, status });
    }
    const notes = "/api/bookings/" + id + "/session-notes";
    const data = {
      subjective: "Test report",
      objective: "Test observation",
      assessment: "Test assessment",
      plan: "Test follow-up",
    };
    await request(app)
      .post(notes)
      .set("Authorization", auth(therapist))
      .send(data)
      .expect(201);
    await request(app)
      .post(notes)
      .set("Authorization", auth(patient))
      .send(data)
      .expect(403);
    await request(app).get(notes).set("Authorization", auth(other)).expect(403);
    const read = await request(app)
      .get(notes)
      .set("Authorization", auth(patient))
      .expect(200);
    expect(read.body.notes[0]).toMatchObject(data);
    const all = await request(app)
      .get("/api/bookings/me")
      .set("Authorization", auth(patient))
      .expect(200);
    expect(all.body.bookings).toContainEqual(
      expect.objectContaining({ id, status: "COMPLETED" }),
    );
    await request(app)
      .patch(path + "/cancel")
      .set("Authorization", auth(patient))
      .send({})
      .expect(400);
  });
  it("rejects a non-launch address despite a shared PIN, without leaking coverage to another patient", async () => {
    const outside = await db.patientAddress.create({
      data: {
        patientId,
        label: "Other",
        addressLine1: "Sample flat",
        locality: "Lanka",
        city: "Varanasi",
        state: "Uttar Pradesh",
        postalCode: "221005",
      },
    });
    await search(other, start, outside.id).expect(403);
    const discovery = await search(patient, start, outside.id).expect(400);
    expect(discovery.body.error.code).toBe("AREA_COMING_SOON");
    expect(discovery.body.error.message).toContain("Coming soon");
    const direct = await book(
      patient,
      randomUUID(),
      "09:00",
      provider,
      outside.id,
    ).expect(400);
    expect(direct.body.error.code).toBe("AREA_COMING_SOON");
    expect(
      await db.booking.count({ where: { patientAddressId: outside.id } }),
    ).toBe(0);
  });
  it("rechecks coverage when an owner corrects the locality, without relying on the street or PIN", async () => {
    const path = "/api/patients/" + patientId + "/addresses";
    const result = await request(app)
      .post(path)
      .set("Authorization", auth(patient))
      .send({
        label: "Test address",
        addressLine1: "Example street, Nagwa",
        locality: "Sundarpur",
        city: "Varanasi",
        state: "Uttar Pradesh",
        postalCode: "221005",
      })
      .expect(201);
    const address = result.body.address;
    expect(address.homeVisitSupported).toBe(false);
    const corrected = await request(app)
      .patch(path + "/" + address.id)
      .set("Authorization", auth(patient))
      .send({ locality: "Nagwa" })
      .expect(200);
    expect(corrected.body.address).toMatchObject({
      id: address.id,
      postalCode: "221005",
      locality: "Nagwa",
      homeVisitSupported: true,
    });
    const matches = await search(patient, start, address.id).expect(200);
    expect(matches.body.providers).toContainEqual(
      expect.objectContaining({ id: provider }),
    );
  });
  it("uses each provider’s full window and returns only public profile fields", async () => {
    const result = await search(patient);
    expect(result.status).toBe(200);
    expect(result.body.providers).toEqual([
      { id: provider, displayName: "one" },
    ]);
    expect(
      (await search(patient, new Date(day + "T11:30:00+05:30").toISOString()))
        .body.total,
    ).toBe(0);
    expect((await search(other)).status).toBe(403);
  });
  it("rejects an unavailable provider and another patient's address even without discovery", async () => {
    expect(
      (await book(patient, randomUUID(), "09:00", otherProvider)).status,
    ).toBe(409);
    expect((await book(other, randomUUID())).status).toBe(403);
    expect((await book(patient, randomUUID(), "11:30")).status).toBe(409);
  });
  it("creates one assignment, confirms only for the selected therapist and reuses the same request key", async () => {
    const key = randomUUID();
    const created = await book(patient, key);
    expect(created.status).toBe(201);
    const id = created.body.booking.id;
    expect(created.body.booking.scheduledStart).toBe(start);
    expect((await book(patient, key)).body.booking.id).toBe(id);
    expect((await search(patient)).body.total).toBe(0);
    const list = await request(app)
      .get("/api/home-visits/assigned")
      .set("Authorization", auth(therapist));
    expect(
      list.body.homeVisits.filter(
        (v: { status: string }) => v.status === "ASSIGNED",
      ),
    ).toEqual([expect.objectContaining({ bookingId: id, status: "ASSIGNED" })]);
    const accept = (who: string) =>
      request(app)
        .patch("/api/home-visits/" + id + "/accept")
        .set("Authorization", auth(who))
        .send({});
    expect((await accept(otherTherapist)).status).toBe(403);
    expect((await accept(therapist)).status).toBe(200);
    const read = await request(app)
      .get("/api/home-visits/me")
      .set("Authorization", auth(patient));
    expect(read.body.homeVisits[0].booking.status).toBe("CONFIRMED");
    expect(
      (
        await request(app)
          .patch("/api/home-visits/" + id + "/cancel")
          .set("Authorization", auth(patient))
          .send({})
      ).status,
    ).toBe(200);
    expect((await search(patient)).body.total).toBe(1);
  });
  it("only reserves one of two overlapping requests", async () => {
    const statuses = await Promise.all([
      book(patient, randomUUID(), "10:00"),
      book(patient, randomUUID(), "10:15"),
    ]);
    expect(statuses.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe("Free intro calls and referrals", () => {
  const route = "/api/intro-calls";
  const mine = (token: string) =>
    request(app)
      .get(route + "/me")
      .set("Authorization", auth(token));
  const payload = () => ({
    serviceId,
    physiotherapistId: provider,
    preferredAt: start,
    phone: "9000000000",
  });
  const submit = (token: string, data: object) =>
    request(app).post(route).set("Authorization", auth(token)).send(data);
  const change = (token: string, id: string, status: string) =>
    request(app)
      .patch(route + "/" + id)
      .set("Authorization", auth(token))
      .send({ status });
  it("issues a stable personal code and links a new patient only for a valid referral", async () => {
    const { referralCode } = (await mine(patient).expect(200)).body;
    expect(referralCode).toMatch(/^[A-F0-9]{12}$/);
    expect((await mine(patient)).body.referralCode).toBe(referralCode);
    expect((await mine(other)).body.referralCode).not.toBe(referralCode);
    expect((await mine(therapist)).body.referralCode).toBeUndefined();
    const signup = {
      name: "Referred Patient",
      email: run + "refer@example.test",
      emailCode: await codeFor(run + "refer@example.test"),
      role: "PATIENT",
      password: randomUUID(),
    };
    await request(app)
      .post("/api/auth/register")
      .send({ ...signup, referralCode: "000000000000" })
      .expect(400);
    const result = await request(app)
      .post("/api/auth/register")
      .send({ ...signup, referralCode: referralCode.toLowerCase() })
      .expect(201);
    users.push(result.body.user.id);
    const profile = await db.patient.findUniqueOrThrow({
      where: { userId: result.body.user.id },
    });
    expect(profile.referredById).toBe(patientId);
    const record = await request(app)
      .get("/api/patients/" + profile.id)
      .set("Authorization", auth(result.body.accessToken))
      .expect(200);
    expect(record.body.patient).not.toHaveProperty("referredById");
    expect(record.body.patient).not.toHaveProperty("referralCode");
    await request(app)
      .patch("/api/patients/" + profile.id)
      .set("Authorization", auth(result.body.accessToken))
      .send({ referredById: null })
      .expect(400);
  });
  it("checks the active provider, role, treatment, phone and future IST time", async () => {
    await request(app)
      .get(route + "/me")
      .expect(401);
    const result = await request(app)
      .get(route + "/providers")
      .set("Authorization", auth(patient))
      .query({ serviceId })
      .expect(200);
    expect(result.body.providers).toEqual([
      { id: provider, displayName: "one" },
      { id: otherProvider, displayName: "two" },
    ]);
    await submit(therapist, payload()).expect(403);
    for (const invalid of [
      { phone: "123" },
      { preferredAt: new Date(0).toISOString() },
      { preferredAt: new Date(day + "T08:30:00+05:30").toISOString() },
      { patientId },
      { serviceId: provider },
    ]) {
      await submit(patient, { ...payload(), ...invalid }).expect(400);
    }
  });
  it("shows safe profiles and real alternative times instead of offering an overlapping visit or call", async () => {
    const testDay = new Date(+new Date(date) + 5 * 86400000)
      .toISOString()
      .slice(0, 10);
    const testStart = new Date(testDay + "T09:00:00+05:30").toISOString();
    const leave = await db.availabilityException.create({
      data: {
        physiotherapistId: otherProvider,
        date: new Date(testDay + "T00:00:00.000Z"),
        type: "LEAVE",
      },
    });
    const visit = await db.booking.create({
      data: {
        patientId,
        serviceId,
        physiotherapistId: provider,
        visitType: "HOME_VISIT",
        patientAddressId: addressId,
        scheduledStart: new Date(testStart),
        scheduledEnd: new Date(+new Date(testStart) + 45 * 60000),
        durationMinutes: 45,
        status: "ACCEPTED",
      },
    });
    await db.physiotherapist.update({
      where: { id: provider },
      data: {
        qualification: "BPT",
        specialization: "Rehabilitation",
        yearsOfExperience: 4,
        bio: "Test profile",
        licenseNumber: run + "profile",
      },
    });
    try {
      const visits = await search(patient, testStart)
        .query({ includeTimes: "true" })
        .expect(200);
      expect(visits.body.providers).toEqual([]);
      const [match] = visits.body.alternatives;
      expect(match).toMatchObject({
        id: provider,
        displayName: "one",
        qualification: "BPT",
        specialization: "Rehabilitation",
        yearsOfExperience: 4,
        bio: "Test profile",
      });
      expect(match.availableTimes[0]).toBe("09:45");
      expect(match.availableTimes.at(-1)).toBe("11:15");
      expect(match).not.toHaveProperty("licenseNumber");
      expect(match).not.toHaveProperty("user");
      expect(match).not.toHaveProperty("phone");
      expect(match).not.toHaveProperty("patientId");
      const calls = await request(app)
        .get(route + "/providers")
        .set("Authorization", auth(patient))
        .query({ serviceId, preferredAt: testStart })
        .expect(200);
      expect(calls.body.providers).toEqual([]);
      expect(calls.body.alternatives[0].availableTimes[0]).toBe("10:00");
      await submit(patient, { ...payload(), preferredAt: testStart }).expect(
        409,
      );
      await submit(patient, {
        ...payload(),
        physiotherapistId: otherProvider,
        preferredAt: testStart,
      }).expect(409);
      const later = new Date(testDay + "T10:00:00+05:30").toISOString();
      const available = await request(app)
        .get(route + "/providers")
        .set("Authorization", auth(patient))
        .query({ serviceId, preferredAt: later })
        .expect(200);
      expect(available.body.providers.map((p: { id: string }) => p.id)).toEqual(
        [provider],
      );
    } finally {
      await db.booking.delete({ where: { id: visit.id } });
      await db.availabilityException.delete({ where: { id: leave.id } });
      await db.physiotherapist.update({
        where: { id: provider },
        data: {
          qualification: null,
          specialization: null,
          yearsOfExperience: 0,
          bio: null,
          licenseNumber: null,
        },
      });
    }
  });
  it("lets the verified clinician choose a treatment and a neighbourhood without opening all of Varanasi", async () => {
    const servicePath = "/api/services/me/services/" + serviceId;
    const areas = "/api/service-areas";
    const existing = await db.serviceArea.findFirstOrThrow({
      where: { physiotherapistId: provider },
    });
    const toggle = (isActive: boolean) =>
      request(app)
        .patch(servicePath)
        .set("Authorization", auth(therapist))
        .send({ isActive });
    await request(app)
      .patch(servicePath)
      .set("Authorization", auth(patient))
      .send({ isActive: false })
      .expect(403);
    await toggle(false).expect(200);
    expect((await search(patient)).body.providers).toEqual([]);
    await toggle(true).expect(200);
    const added = await request(app)
      .post(areas)
      .set("Authorization", auth(therapist))
      .send({
        name: "Varanasi: Bhulanpur",
        city: "Varanasi",
        state: "Uttar Pradesh",
      })
      .expect(201);
    const url = areas + "/" + added.body.serviceArea.id;
    await request(app)
      .post(areas)
      .set("Authorization", auth(therapist))
      .send({
        name: "Varanasi: Bhulanpur",
        city: "Varanasi",
        state: "Uttar Pradesh",
      })
      .expect(409);
    try {
      await request(app)
        .patch(url)
        .set("Authorization", auth(otherTherapist))
        .send({ isActive: false })
        .expect(403);
      await db.serviceArea.update({
        where: { id: existing.id },
        data: { isActive: false },
      });
      expect(
        (await search(patient).query({ includeTimes: "true" })).body,
      ).toMatchObject({ providers: [], alternatives: [] });
      await request(app)
        .patch(url)
        .set("Authorization", auth(therapist))
        .send({ name: "Varanasi: Nagwa" })
        .expect(200);
      await db.patientAddress.update({
        where: { id: addressId },
        data: { state: "U.P." },
      });
      expect((await search(patient)).body.providers).toEqual([
        { id: provider, displayName: "one" },
      ]);
    } finally {
      await db.patientAddress.update({
        where: { id: addressId },
        data: { state: "Uttar Pradesh" },
      });
      await db.serviceArea.update({
        where: { id: existing.id },
        data: { isActive: true },
      });
      await db.serviceArea.delete({ where: { id: added.body.serviceArea.id } });
    }
  });
  it("restricts receptionists to their clinic's calls and prevents an overlapping confirmation", async () => {
    const clinic = await db.clinic.create({
      data: { name: "Desk clinic", slug: run + "desk" },
    });
    const { id: staff } = await person("RECEPTIONIST", "reception");
    const admin = await person("PLATFORM_ADMIN", "deskAdmin");
    const staffUser = await db.user.update({
      where: { id: staff },
      data: { clinicId: clinic.id, callDeskOnly: true },
    });
    const token = generateAccessToken({
      sub: staff,
      email: staffUser.email,
      role: "RECEPTIONIST",
      clinicId: clinic.id,
    });
    const providerUser = (
      await db.physiotherapist.findUniqueOrThrow({ where: { id: provider } })
    ).userId;
    const get = (key: string) =>
      request(app).get("/api/reception/calls").set("Authorization", auth(key));
    const post = (id: string, data: object) =>
      request(app)
        .patch("/api/reception/calls/" + id)
        .set("Authorization", auth(token))
        .send({ status: "CONFIRMED", expectedAt: start, ...data });
    const call = await db.introCall.create({
      data: { ...payload(), preferredAt: new Date(start), patientId },
    });
    const visit = await db.booking.create({
      data: {
        patientId,
        serviceId,
        physiotherapistId: provider,
        visitType: "HOME_VISIT",
        patientAddressId: addressId,
        scheduledStart: new Date(start),
        scheduledEnd: new Date(+new Date(start) + 45 * 60000),
        durationMinutes: 45,
        status: "ACCEPTED",
      },
    });
    try {
      await get(patient).expect(403);
      await get(therapist).expect(403);
      expect((await get(token).expect(200)).body.calls).toEqual([]);
      await post(call.id, {}).expect(404);
      await db.user.update({
        where: { id: providerUser },
        data: { clinicId: clinic.id },
      });
      await db.physiotherapist.update({
        where: { id: provider },
        data: { clinicId: clinic.id },
      });
      for (const key of [admin.token, token]) {
        const response = await get(key).expect(200);
        expect(response.body.calls[0]).toMatchObject({
          id: call.id,
          conflict: true,
          phone: "9000000000",
          patient: { firstName: "A", lastName: "Test" },
        });
        expect(response.body.calls[0].patient).not.toHaveProperty("id");
      }
      await request(app)
        .get("/api/physiotherapists/" + provider + "/documents")
        .set("Authorization", auth(token))
        .expect(403);
      await request(app)
        .get("/api/patients/" + patientId)
        .set("Authorization", auth(token))
        .expect(403);
      await request(app)
        .patch("/api/bookings/" + visit.id + "/accept")
        .set("Authorization", auth(token))
        .send({})
        .expect(403);
      const task = (key: string, body: object) =>
        request(app)
          .patch("/api/reception/calls/" + call.id + "/work")
          .set("Authorization", auth(key))
          .send(body);
      await task(patient, { action: "CLAIM", version: 0 }).expect(403);
      await task(token, {
        action: "ASSIGN",
        version: 0,
        ownerId: staff,
      }).expect(403);
      await task(admin.token, {
        action: "ASSIGN",
        version: 0,
        ownerId: providerUser,
      }).expect(400);
      await task(admin.token, {
        action: "ASSIGN",
        version: 0,
        ownerId: staff,
      }).expect(200);
      await task(token, { action: "CLAIM", version: 0 }).expect(409);
      await task(admin.token, {
        action: "NO_ANSWER",
        version: 1,
        followUpAt: start,
      }).expect(403);
      await task(token, {
        action: "NO_ANSWER",
        version: 1,
        followUpAt: start,
      }).expect(200);
      expect(
        (await get(token)).body.calls.find(
          (c: { id: string }) => c.id === call.id,
        ).work,
      ).toMatchObject({ mine: true, version: 2, followUpAt: start });
      await post(call.id, {}).expect(409);
      await post(call.id, { workVersion: 2 }).expect(409);
      expect((await mine(patient)).body.calls[0]).not.toHaveProperty("work");
      expect(
        (await db.introCall.findUniqueOrThrow({ where: { id: call.id } }))
          .status,
      ).toBe("REQUESTED");
      const preferredAt = new Date(
        +new Date(start) + 86400000 + 3600000,
      ).toISOString();
      await post(call.id, { preferredAt }).expect(400);
      await post(call.id, {
        preferredAt,
        patientAgreed: true,
        workVersion: 2,
      }).expect(200);
      expect(
        (
          await db.callbackWork.findUniqueOrThrow({
            where: { callId: call.id },
          })
        ).followUpAt,
      ).toBeNull();
      expect(await db.callbackEvent.count({ where: { callId: call.id } })).toBe(
        3,
      );
      await post(call.id, { preferredAt, patientAgreed: true }).expect(409);
      expect((await mine(patient)).body.calls[0]).toMatchObject({
        preferredAt,
        status: "CONFIRMED",
      });
      expect(
        (await db.booking.findUniqueOrThrow({ where: { id: visit.id } }))
          .status,
      ).toBe("ACCEPTED");
      expect(
        (await search(patient, preferredAt)).body.providers.some(
          (p: { id: string }) => p.id === provider,
        ),
      ).toBe(false);
      const late = (key: string) =>
        request(app).get("/api/reception/late-visits").set("Authorization", auth(key));
      await late(patient).expect(403);
      await late(therapist).expect(403);
      await db.booking.update({
        where: { id: visit.id },
        data: { clinicId: clinic.id, status: "CONFIRMED", homeVisit: { create: { status: "ACCEPTED" } } },
      });
      expect((await late(token).expect(200)).body.visits).toEqual([]);
      const past = new Date(Date.now() - 60000);
      await db.booking.update({
        where: { id: visit.id },
        data: { scheduledStart: past, scheduledEnd: new Date(+past + 45 * 60000) },
      });
      await db.booking.update({ where: { id: visit.id }, data: { clinicId: null } });
      expect((await late(token).expect(200)).body.visits).toEqual([]);
      await db.booking.update({ where: { id: visit.id }, data: { clinicId: clinic.id } });
      const overdue = await late(token).expect(200);
      expect(overdue.headers["cache-control"]).toContain("no-store");
      expect(overdue.body.visits).toEqual([{
        id: visit.id,
        scheduledStart: past.toISOString(),
        physiotherapist: { displayName: "one" },
        homeVisit: { status: "ACCEPTED" },
      }]);
      await db.homeVisit.update({ where: { bookingId: visit.id }, data: { status: "ON_THE_WAY" } });
      expect((await late(token).expect(200)).body.visits).toHaveLength(1);
      await db.homeVisit.update({ where: { bookingId: visit.id }, data: { status: "IN_SESSION" } });
      expect((await late(token).expect(200)).body.visits).toEqual([]);
      await db.user.update({
        where: { id: staff },
        data: { accountStatus: "INACTIVE" },
      });
      await get(token).expect(403);
    } finally {
      await db.introCall.delete({ where: { id: call.id } });
      await db.booking.delete({ where: { id: visit.id } });
      await db.user.update({
        where: { id: providerUser },
        data: { clinicId: null },
      });
      await db.physiotherapist.update({
        where: { id: provider },
        data: { clinicId: null },
      });
      await db.clinic.delete({ where: { id: clinic.id } });
    }
  });
  it("prevents duplicates and shares requests only with the booking patient and assigned therapist", async () => {
    const responses = await Promise.all([
      submit(patient, payload()),
      submit(patient, payload()),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const { id } = responses.find((r) => r.status === 201)!.body.call;
    expect((await mine(other)).body.calls).toEqual([]);
    expect((await mine(otherTherapist)).body.calls).toEqual([]);
    expect((await mine(therapist)).body.calls[0]).toMatchObject({
      id,
      status: "REQUESTED",
      phone: "9000000000",
    });
    await change(other, id, "CANCELLED").expect(404);
    await change(otherTherapist, id, "CONFIRMED").expect(404);
    await change(patient, id, "CONFIRMED").expect(403);
    await change(therapist, id, "CONFIRMED").expect(200);
    expect((await mine(patient)).body.calls[0].status).toBe("CONFIRMED");
    await change(therapist, id, "COMPLETED").expect(409);
    await change(patient, id, "CANCELLED").expect(200);
    await change(therapist, id, "CONFIRMED").expect(409);
    await submit(patient, payload()).expect(201);
  });
});

describe("Varanasi home visit zones", () => {
  const region = { city: "Varanasi", state: "Uttar Pradesh" };
  it.each([
    "Nagwa",
    "Bhulanpur",
    "DLW",
    "Chitaipur",
    "Maduwadih",
    "Mahmorganj",
    "Manduadih",
    "Mahmoorganj",
    "D.L.W.",
    "  nagwa ",
  ])("accepts %s", (locality) => {
    expect(homeVisitZone({ ...region, locality })).not.toBeNull();
  });
  it("does not allow a partial name, a missing locality or a different city or state", () => {
    expect(homeVisitZone({ ...region, locality: "Near Nagwa" })).toBeNull();
    expect(homeVisitZone({ ...region, locality: null })).toBeNull();
    expect(
      homeVisitZone({ ...region, city: "Lucknow", locality: "Nagwa" }),
    ).toBeNull();
    expect(
      homeVisitZone({ ...region, state: "Bihar", locality: "Nagwa" }),
    ).toBeNull();
  });
});
