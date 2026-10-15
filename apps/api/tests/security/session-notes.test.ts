import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PrismaClient, type Role } from "@prisma/client";
import app from "../../src/index.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";

/**
 * Phase E - treatment session notes.
 *
 * Covers POST/GET /api/bookings/:id/session-notes:
 *  - assigned physiotherapist, same-clinic staff, and the owning patient can read;
 *  - only physiotherapist/clinic staff can create (patient create is denied);
 *  - cross-patient, cross-tenant, unassigned-physio, and PLATFORM_ADMIN are denied;
 *  - denied writes never mutate; note content never leaks to unauthorized responses;
 *  - list pagination works with and without explicit query params.
 */

const prisma = new PrismaClient();
const RUN = `sn${Date.now().toString(36)}`;
const email = (n: string) => `${RUN}.${n}@example.test`;
const slug = (n: string) => `${RUN}-${n}`;

const DUMMY_HASH =
  "$2a$12$abcdefghijklmnopqrstuu1OqXo8Hk0m0YtG0m0YtG0m0YtG0m0YtG0m0Y";

/** Distinctive clinical content used to prove no leakage to denied responses. */
const MARKER = `SECRETNOTE_${RUN}`;

const ids = {
  users: [] as string[],
  clinics: [] as string[],
  services: [] as string[],
  bookings: [] as string[],
};

let clinicA = "";
let clinicB = "";
let serviceId = "";
let physio1UserId = "";
let bookingId = ""; // CONFIRMED - primary note target
let completedBookingId = ""; // COMPLETED - post-session documentation target
let cancelledBookingId = ""; // CANCELLED - non-mutable status target

interface Tokens {
  patient: string;
  patient2: string;
  physio1: string;
  physio2: string;
  clinicAdminA: string;
  clinicAdminB: string;
  receptionistA: string;
  platformAdmin: string;
}
let tokens: Tokens;

function tok(sub: string, role: Role, clinicId: string | null, mail: string): string {
  return generateAccessToken({ sub, email: mail, role, clinicId });
}

function futureDay(offset: number, hour = 10): Date {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(hour, 0, 0, 0);
  return d;
}

async function noteCount(booking: string): Promise<number> {
  return prisma.sessionNote.count({ where: { bookingId: booking } });
}

function expectNoContentLeak(res: request.Response): void {
  expect(JSON.stringify(res.body)).not.toContain(MARKER);
}

const validNote = {
  subjective: `S_${RUN}`,
  objective: `O_${RUN}`,
  assessment: `A_${RUN}`,
  plan: MARKER,
};

beforeAll(async () => {
  const cA = await prisma.clinic.create({ data: { name: "Clinic A", slug: slug("a") } });
  const cB = await prisma.clinic.create({ data: { name: "Clinic B", slug: slug("b") } });
  clinicA = cA.id;
  clinicB = cB.id;
  ids.clinics.push(cA.id, cB.id);

  const svc = await prisma.service.create({
    data: { name: `Physio ${RUN}`, slug: slug("svc"), visitType: "CLINIC_VISIT", isActive: true },
  });
  serviceId = svc.id;
  ids.services.push(svc.id);

  const mkUser = async (n: string, role: Role, clinicId: string | null) => {
    const u = await prisma.user.create({
      data: { name: `User ${n}`, email: email(n), passwordHash: DUMMY_HASH, role, accountStatus: "ACTIVE", clinicId },
    });
    ids.users.push(u.id);
    return u;
  };

  const patientU = await mkUser("patient", "PATIENT", null);
  const patient2U = await mkUser("patient2", "PATIENT", null);
  const physio1U = await mkUser("physio1", "PHYSIOTHERAPIST", clinicA);
  const physio2U = await mkUser("physio2", "PHYSIOTHERAPIST", clinicA);
  const clinicAdminU = await mkUser("adminA", "CLINIC_ADMIN", clinicA);
  const clinicAdminBU = await mkUser("adminB", "CLINIC_ADMIN", clinicB);
  const recepAU = await mkUser("recepA", "RECEPTIONIST", clinicA);
  const platformU = await mkUser("platform", "PLATFORM_ADMIN", null);

  physio1UserId = physio1U.id;

  const patientRec = await prisma.patient.create({
    data: { userId: patientU.id, firstName: "Note", lastName: "Patient", email: email("patient") },
  });
  await prisma.patient.create({
    data: { userId: patient2U.id, firstName: "Other", lastName: "Patient", email: email("patient2") },
  });

  const physio1 = await prisma.physiotherapist.create({
    data: { userId: physio1U.id, displayName: `PT One ${RUN}`, clinicId: clinicA, verificationStatus: "VERIFIED" },
  });
  const physio2 = await prisma.physiotherapist.create({
    data: { userId: physio2U.id, displayName: `PT Two ${RUN}`, clinicId: clinicA, verificationStatus: "VERIFIED" },
  });

  const mkBooking = async (status: "CONFIRMED" | "COMPLETED" | "CANCELLED", offset: number) => {
    const start = futureDay(offset, 10);
    const b = await prisma.booking.create({
      data: {
        patientId: patientRec.id,
        physiotherapistId: physio1.id,
        serviceId,
        clinicId: clinicA,
        visitType: "CLINIC_VISIT",
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 3600000),
        durationMinutes: 60,
        status,
      },
    });
    ids.bookings.push(b.id);
    return b.id;
  };

  bookingId = await mkBooking("CONFIRMED", 60);
  completedBookingId = await mkBooking("COMPLETED", 61);
  cancelledBookingId = await mkBooking("CANCELLED", 62);

  tokens = {
    patient: tok(patientU.id, "PATIENT", null, email("patient")),
    patient2: tok(patient2U.id, "PATIENT", null, email("patient2")),
    physio1: tok(physio1U.id, "PHYSIOTHERAPIST", clinicA, email("physio1")),
    physio2: tok(physio2U.id, "PHYSIOTHERAPIST", clinicA, email("physio2")),
    clinicAdminA: tok(clinicAdminU.id, "CLINIC_ADMIN", clinicA, email("adminA")),
    clinicAdminB: tok(clinicAdminBU.id, "CLINIC_ADMIN", clinicB, email("adminB")),
    receptionistA: tok(recepAU.id, "RECEPTIONIST", clinicA, email("recepA")),
    platformAdmin: tok(platformU.id, "PLATFORM_ADMIN", null, email("platform")),
  };
});

afterAll(async () => {
  await prisma.sessionNote.deleteMany({ where: { bookingId: { in: ids.bookings } } });
  await prisma.booking.deleteMany({ where: { id: { in: ids.bookings } } });
  await prisma.physiotherapist.deleteMany({ where: { userId: { in: ids.users } } });
  await prisma.patient.deleteMany({ where: { userId: { in: ids.users } } });
  await prisma.service.deleteMany({ where: { id: { in: ids.services } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
  await prisma.clinic.deleteMany({ where: { id: { in: ids.clinics } } });
});

describe("POST /api/bookings/:id/session-notes", () => {
  it("assigned physiotherapist creates a note (201) with correct author and content", async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send(validNote);
    expect(res.status).toBe(201);
    expect(res.body.sessionNote).toBeDefined();
    expect(res.body.sessionNote.bookingId).toBe(bookingId);
    expect(res.body.sessionNote.authorUserId).toBe(physio1UserId);
    expect(res.body.sessionNote.subjective).toBe(validNote.subjective);
    expect(res.body.sessionNote.plan).toBe(MARKER);
    const rows = await prisma.sessionNote.findMany({ where: { bookingId } });
    expect(rows.length).toBe(1);
    expect(rows[0].authorUserId).toBe(physio1UserId);
  });

  it("same-clinic receptionist can create a note (201)", async () => {
    const res = await request(app)
      .post(`/api/bookings/${completedBookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.receptionistA}`)
      .send(validNote);
    expect(res.status).toBe(201);
    expect(res.body.sessionNote.authorUserId).not.toBe(physio1UserId);
  });

  it("documentation is allowed for a COMPLETED booking (201)", async () => {
    const res = await request(app)
      .post(`/api/bookings/${completedBookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send(validNote);
    expect(res.status).toBe(201);
  });

  it("patient cannot create session notes (403) and nothing is written", async () => {
    const before = await noteCount(bookingId);
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.patient}`)
      .send(validNote);
    expect(res.status).toBe(403);
    expect(await noteCount(bookingId)).toBe(before);
  });

  it("unassigned physiotherapist is denied (403) with no mutation", async () => {
    const before = await noteCount(bookingId);
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio2}`)
      .send(validNote);
    expect(res.status).toBe(403);
    expectNoContentLeak(res);
    expect(await noteCount(bookingId)).toBe(before);
  });

  it("cross-tenant clinic staff are denied (403) with no mutation", async () => {
    const before = await noteCount(bookingId);
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.clinicAdminB}`)
      .send(validNote);
    expect(res.status).toBe(403);
    expectNoContentLeak(res);
    expect(await noteCount(bookingId)).toBe(before);
  });

  it("PLATFORM_ADMIN is denied (403) with no mutation", async () => {
    const before = await noteCount(bookingId);
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`)
      .send(validNote);
    expect(res.status).toBe(403);
    expectNoContentLeak(res);
    expect(await noteCount(bookingId)).toBe(before);
  });

  it("invalid payload returns 400 VALIDATION_ERROR and writes nothing", async () => {
    const before = await noteCount(bookingId);
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send({ ...validNote, subjective: "" });
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe("VALIDATION_ERROR");
    expect(await noteCount(bookingId)).toBe(before);
  });

  it("non-cuid booking id returns 400", async () => {
    const res = await request(app)
      .post("/api/bookings/not-a-cuid/session-notes")
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send(validNote);
    expect(res.status).toBe(400);
  });

  it("unknown booking id returns 404", async () => {
    const unknownId = `c${"x".repeat(23)}`;
    const res = await request(app)
      .post(`/api/bookings/${unknownId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send(validNote);
    expect(res.status).toBe(404);
  });

  it("cancelled booking rejects note creation (400 INVALID_STATUS) with no mutation", async () => {
    const before = await noteCount(cancelledBookingId);
    const res = await request(app)
      .post(`/api/bookings/${cancelledBookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send(validNote);
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe("INVALID_STATUS");
    expect(await noteCount(cancelledBookingId)).toBe(before);
  });

  it("append-only model: rapid duplicate submissions are both persisted", async () => {
    const before = await noteCount(completedBookingId);
    const a = await request(app)
      .post(`/api/bookings/${completedBookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send(validNote);
    const b = await request(app)
      .post(`/api/bookings/${completedBookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`)
      .send(validNote);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(await noteCount(completedBookingId)).toBe(before + 2);
  });

  it("unauthenticated create is rejected (401)", async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/session-notes`)
      .send(validNote);
    expect(res.status).toBe(401);
  });
});

describe("GET /api/bookings/:id/session-notes", () => {
  it("assigned physiotherapist reads notes with no query params (defaults applied)", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(20);
    expect(res.body.notes.length).toBe(1);
    expect(res.body.notes[0].plan).toBe(MARKER);
  });

  it("pagination params are coerced and respected", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes?page=1&limit=1`)
      .set("Authorization", `Bearer ${tokens.physio1}`);
    expect(res.status).toBe(200);
    expect(res.body.notes.length).toBe(1);
    expect(res.body.limit).toBe(1);
    expect(res.body.page).toBe(1);
  });

  it("same-clinic admin and receptionist can read", async () => {
    const admin = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.clinicAdminA}`);
    expect(admin.status).toBe(200);
    expect(admin.body.total).toBe(1);
    const recep = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.receptionistA}`);
    expect(recep.status).toBe(200);
  });

  it("owning patient can read their booking's notes", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.patient}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.notes[0].plan).toBe(MARKER);
  });

  it("another patient cannot read (403) and content does not leak", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.patient2}`);
    expect(res.status).toBe(403);
    expectNoContentLeak(res);
  });

  it("unassigned physiotherapist cannot read (403) and content does not leak", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio2}`);
    expect(res.status).toBe(403);
    expectNoContentLeak(res);
  });

  it("cross-tenant staff cannot read (403) and content does not leak", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.clinicAdminB}`);
    expect(res.status).toBe(403);
    expectNoContentLeak(res);
  });

  it("PLATFORM_ADMIN cannot read (403) and content does not leak", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect(res.status).toBe(403);
    expectNoContentLeak(res);
  });

  it("unauthenticated read is rejected (401)", async () => {
    const res = await request(app).get(`/api/bookings/${bookingId}/session-notes`);
    expect(res.status).toBe(401);
  });

  it("unknown booking returns 404 on read", async () => {
    const unknownId = `c${"y".repeat(23)}`;
    const res = await request(app)
      .get(`/api/bookings/${unknownId}/session-notes`)
      .set("Authorization", `Bearer ${tokens.physio1}`);
    expect(res.status).toBe(404);
  });
});
