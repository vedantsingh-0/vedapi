import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import type { BookingStatus } from "@prisma/client";
import app from "../../src/index.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";

/**
 * Stage 1 / Phase 1 — Patient authorization regression tests.
 *
 * Verifies the approved policy:
 *  - Patients: own records only.
 *  - Clinic physiotherapists require both a matching clinic and a booking.
 *  - Independent physiotherapists: booking-linked access only (null clinicId
 *    never grants broad access).
 *  - PLATFORM_ADMIN patient access remains DENIED while audit logging is
 *    deferred.
 *  - Archived patients cannot create bookings.
 *
 * Runs against the dedicated, guarded test database. All fixtures are created
 * and torn down here; nothing depends on pre-existing DEV-* data. Tokens are
 * minted in-process and never printed.
 */

const prisma = new PrismaClient();

// Unique prefix so a re-run never collides with leftovers.
const RUN = `pz${Date.now().toString(36)}`;
const email = (n: string) => `${RUN}.${n}@example.test`;
const slug = (n: string) => `${RUN}-${n}`;

// Dummy bcrypt-shaped hash — never verified, never printed.
const DUMMY_HASH =
  "$2a$12$abcdefghijklmnopqrstuu1OqXo8Hk0m0YtG0m0YtG0m0YtG0m0YtG0m0Y"; // 60 chars

interface Tokens {
  patient1: string;
  patient2: string;
  clinicPhysio: string;
  indepPhysio: string;
  clinicAdmin: string;
  platformAdmin: string;
  archived: string;
}

const ids: {
  users: string[];
  clinics: string[];
  physios: string[];
  physioServices: string[];
  patients: string[];
  services: string[];
  bookings: string[];
} = { users: [], clinics: [], physios: [], physioServices: [], patients: [], services: [], bookings: [] };

let clinicA = "";
let clinicB = "";
let serviceId = "";
let clinicPhysioId = "";
let indepPhysioId = "";
let patient1Id = "";
let patient2Id = "";
let unrelatedPatientId = "";
let linkedPatientId = "";
let tokens: Tokens;

function tok(sub: string, role: string, clinicId: string | null, mail: string | null): string {
  return generateAccessToken({ sub, email: mail, role, clinicId });
}


beforeAll(async () => {
  const cA = await prisma.clinic.create({ data: { name: "Clinic A", slug: slug("a") } });
  const cB = await prisma.clinic.create({ data: { name: "Clinic B", slug: slug("b") } });
  clinicA = cA.id;
  clinicB = cB.id;
  ids.clinics.push(cA.id, cB.id);

  // Service (CLINIC_VISIT so booking creation needs no address)
  const svc = await prisma.service.create({
    data: { name: "Physio Session", slug: slug("svc"), visitType: "CLINIC_VISIT", isActive: true },
  });
  serviceId = svc.id;
  ids.services.push(svc.id);

  const mkUser = async (
    n: string,
    role: "PATIENT" | "PHYSIOTHERAPIST" | "CLINIC_ADMIN" | "PLATFORM_ADMIN",
    clinicId: string | null,
  ) => {
    const u = await prisma.user.create({
      data: { name: `User ${n}`, email: email(n), passwordHash: DUMMY_HASH, role, accountStatus: "ACTIVE", clinicId },
    });
    ids.users.push(u.id);
    return u;
  };

  const p1u = await mkUser("patient1", "PATIENT", null);
  const p2u = await mkUser("patient2", "PATIENT", null);
  const clinicPhysioU = await mkUser("clinicphysio", "PHYSIOTHERAPIST", clinicA);
  const indepPhysioU = await mkUser("indepphysio", "PHYSIOTHERAPIST", null);
  const clinicAdminU = await mkUser("clinicadmin", "CLINIC_ADMIN", clinicA);
  const platformAdminU = await mkUser("platformadmin", "PLATFORM_ADMIN", null);
  const archivedU = await mkUser("archived", "PATIENT", null);

  const clinicPhysio = await prisma.physiotherapist.create({
    data: { userId: clinicPhysioU.id, clinicId: clinicA, displayName: "Clinic Physio", verificationStatus: "VERIFIED", isActive: true },
  });
  const indepPhysio = await prisma.physiotherapist.create({
    data: { userId: indepPhysioU.id, clinicId: null, displayName: "Indep Physio", verificationStatus: "VERIFIED", isActive: true },
  });
  clinicPhysioId = clinicPhysio.id;
  indepPhysioId = indepPhysio.id;
  ids.physios.push(clinicPhysio.id, indepPhysio.id);

  const ps = await prisma.physiotherapistService.create({
    data: { physiotherapistId: clinicPhysio.id, serviceId, isActive: true },
  });
  ids.physioServices.push(ps.id);

  const mkPatient = async (n: string, clinicId: string | null, userId: string | null, isActive = true) => {
    const p = await prisma.patient.create({ data: { firstName: n, lastName: "Test", clinicId, userId, isActive } });
    ids.patients.push(p.id);
    return p;
  };

  const p1 = await mkPatient("PatientOne", clinicA, p1u.id);
  const p2 = await mkPatient("PatientTwo", clinicB, p2u.id);
  const unrelated = await mkPatient("Unrelated", null, null);
  const linked = await mkPatient("Linked", null, null); // linked only via booking
  await mkPatient("Archived", null, archivedU.id, false); // exercised via its user token
  patient1Id = p1.id;
  patient2Id = p2.id;
  unrelatedPatientId = unrelated.id;
  linkedPatientId = linked.id;

  // Booking linking the independent physio to `linked` (grants booking-linked access)
  const start = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const booking = await prisma.booking.create({
    data: {
      patientId: linked.id,
      physiotherapistId: indepPhysio.id,
      serviceId,
      clinicId: null,
      visitType: "CLINIC_VISIT",
      scheduledStart: start,
      scheduledEnd: end,
      durationMinutes: 60,
      status: "REQUESTED",
    },
  });
  ids.bookings.push(booking.id);

  tokens = {
    patient1: tok(p1u.id, "PATIENT", null, p1u.email),
    patient2: tok(p2u.id, "PATIENT", null, p2u.email),
    clinicPhysio: tok(clinicPhysioU.id, "PHYSIOTHERAPIST", clinicA, clinicPhysioU.email),
    indepPhysio: tok(indepPhysioU.id, "PHYSIOTHERAPIST", null, indepPhysioU.email),
    clinicAdmin: tok(clinicAdminU.id, "CLINIC_ADMIN", clinicA, clinicAdminU.email),
    platformAdmin: tok(platformAdminU.id, "PLATFORM_ADMIN", null, platformAdminU.email),
    archived: tok(archivedU.id, "PATIENT", null, archivedU.email),
  };
});

afterAll(async () => {
  // FK-safe teardown order.
  await prisma.booking.deleteMany({ where: { id: { in: ids.bookings } } });
  await prisma.physiotherapistService.deleteMany({ where: { id: { in: ids.physioServices } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids.patients } } });
  await prisma.physiotherapist.deleteMany({ where: { id: { in: ids.physios } } });
  await prisma.service.deleteMany({ where: { id: { in: ids.services } } });
  await prisma.clinic.deleteMany({ where: { id: { in: ids.clinics } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
  await prisma.$disconnect();
});

describe("Patient authorization — independent physiotherapist (booking-linked)", () => {
  it("CANNOT read an unrelated patient (403)", async () => {
    const res = await request(app)
      .get(`/api/patients/${unrelatedPatientId}`)
      .set("Authorization", `Bearer ${tokens.indepPhysio}`);
    expect(res.status).toBe(403);
  });

  it("CANNOT update an unrelated patient (403)", async () => {
    const res = await request(app)
      .patch(`/api/patients/${unrelatedPatientId}`)
      .set("Authorization", `Bearer ${tokens.indepPhysio}`)
      .send({ firstName: "Hacked" });
    expect(res.status).toBe(403);
  });

  it("CAN read a legitimately booking-linked patient (200)", async () => {
    const res = await request(app)
      .get(`/api/patients/${linkedPatientId}`)
      .set("Authorization", `Bearer ${tokens.indepPhysio}`);
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe(linkedPatientId);
  });

  it("list contains ONLY booking-linked patients", async () => {
    const res = await request(app)
      .get("/api/patients")
      .set("Authorization", `Bearer ${tokens.indepPhysio}`);
    expect(res.status).toBe(200);
    const returnedIds: string[] = (res.body.patients ?? []).map((p: { id: string }) => p.id);
    expect(returnedIds).toContain(linkedPatientId);
    expect(returnedIds).not.toContain(unrelatedPatientId);
    expect(returnedIds).not.toContain(patient1Id);
    expect(returnedIds).not.toContain(patient2Id);
  });
});

describe("Patient authorization — clinic physiotherapist (clinic-scoped)", () => {
  it("requires a qualifying booking for both list and detail in the same clinic", async () => {
    const auth = `Bearer ${tokens.clinicPhysio}`;
    const check = async (allowed: boolean) => {
      const detail = await request(app).get(`/api/patients/${patient1Id}`).set("Authorization", auth);
      expect(detail.status).toBe(allowed ? 200 : 403);
      const list = await request(app).get("/api/patients").set("Authorization", auth);
      expect(list.status).toBe(200);
      expect(list.body.patients.some((p: { id: string }) => p.id === patient1Id)).toBe(allowed);
    };
    await check(false);
    const start = new Date(Date.now() + 12 * 86400000);
    const booking = await prisma.booking.create({
      data: {
        patientId: patient1Id, physiotherapistId: clinicPhysioId, serviceId, clinicId: clinicA,
        visitType: "CLINIC_VISIT", scheduledStart: start, scheduledEnd: new Date(start.getTime() + 3600000),
        durationMinutes: 60, status: "CONFIRMED",
      },
    });
    ids.bookings.push(booking.id);
    await check(true);
    await prisma.booking.update({ where: { id: booking.id }, data: { status: "CANCELLED" } });
    await check(false);
  });

  it("CANNOT access a patient in another clinic (403)", async () => {
    const res = await request(app)
      .get(`/api/patients/${patient2Id}`)
      .set("Authorization", `Bearer ${tokens.clinicPhysio}`);
    expect(res.status).toBe(403);
  });
});

describe("Patient authorization — patient self-scope", () => {
  it("CAN read its own record (200)", async () => {
    const res = await request(app)
      .get(`/api/patients/${patient1Id}`)
      .set("Authorization", `Bearer ${tokens.patient1}`);
    expect(res.status).toBe(200);
  });

  it("CANNOT read another patient's record (403)", async () => {
    const res = await request(app)
      .get(`/api/patients/${patient2Id}`)
      .set("Authorization", `Bearer ${tokens.patient1}`);
    expect(res.status).toBe(403);
  });
});


describe("Patient creation — clinic isolation", () => {
  it("clinic physio CANNOT create a patient under a foreign clinic (403)", async () => {
    const res = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${tokens.clinicPhysio}`)
      .send({ firstName: "Foreign", lastName: "Patient", clinicId: clinicB });
    expect(res.status).toBe(403);
  });

  it("independent physio CANNOT create a patient under any clinic (403)", async () => {
    const res = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${tokens.indepPhysio}`)
      .send({ firstName: "Clinicful", lastName: "Patient", clinicId: clinicA });
    expect(res.status).toBe(403);
  });

  it("clinic admin CAN create a patient within its own clinic (201) [legit workflow]", async () => {
    const res = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${tokens.clinicAdmin}`)
      .send({ firstName: "Legit", lastName: "ClinicPatient", clinicId: clinicA });
    expect(res.status).toBe(201);
    expect(res.body.patient.clinicId).toBe(clinicA);
    if (res.body.patient?.id) {
      ids.patients.push(res.body.patient.id);
      await prisma.patient.deleteMany({ where: { id: res.body.patient.id } });
    }
  });
});

describe("Archived patient booking enforcement", () => {
  it("archived/inactive patient CANNOT create a booking (4xx PATIENT_INACTIVE)", async () => {
    const future = new Date(Date.now() + 30 * 24 * 3600 * 1000);
    const res = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${tokens.archived}`)
      .send({
        physiotherapistId: clinicPhysioId,
        serviceId,
        visitType: "CLINIC_VISIT",
        date: future.toISOString(),
        startTime: "10:00",
        durationMinutes: 60,
      });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.body.error?.code).toBe("PATIENT_INACTIVE");
  });
});

describe("Platform-admin patient access remains denied (audit deferred)", () => {
  it("CANNOT read a patient record (403)", async () => {
    const res = await request(app)
      .get(`/api/patients/${patient1Id}`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect(res.status).toBe(403);
  });

  it("CANNOT list patients (403)", async () => {
    const res = await request(app)
      .get("/api/patients")
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect(res.status).toBe(403);
  });
});

// Booking-status privacy policy: only ALLOWED statuses establish an
// independent-physiotherapist ↔ patient relationship. CANCELLED / DECLINED /
// EXPIRED must NOT grant access. Both the single-record and list paths share
// one source of truth (LINKED_BOOKING_STATUSES) in the service.
describe("Booking-status privacy policy (independent physiotherapist)", () => {
  const ALLOWED: BookingStatus[] = [
    "REQUESTED",
    "ACCEPTED",
    "CONFIRMED",
    "COMPLETED",
    "NO_SHOW",
    "RESCHEDULED",
  ];
  const EXCLUDED: BookingStatus[] = ["CANCELLED", "DECLINED", "EXPIRED"];

  const start = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);

  const mkPatientWithBooking = async (status: BookingStatus, tag: string): Promise<string> => {
    const p = await prisma.patient.create({
      data: { firstName: `St_${tag}`, lastName: "Test", clinicId: null, userId: null, isActive: true },
    });
    ids.patients.push(p.id);
    const b = await prisma.booking.create({
      data: {
        patientId: p.id,
        physiotherapistId: indepPhysioId,
        serviceId,
        clinicId: null,
        visitType: "CLINIC_VISIT",
        scheduledStart: start,
        scheduledEnd: end,
        durationMinutes: 60,
        status,
      },
    });
    ids.bookings.push(b.id);
    return p.id;
  };

  const allowedIds: Record<string, string> = {};
  const excludedIds: Record<string, string> = {};
  let excludedOnlyId = "";
  let mixedId = "";

  beforeAll(async () => {
    for (const s of ALLOWED) allowedIds[s] = await mkPatientWithBooking(s, `A_${s}`);
    for (const s of EXCLUDED) excludedIds[s] = await mkPatientWithBooking(s, `X_${s}`);
    excludedOnlyId = await mkPatientWithBooking("CANCELLED", "exclOnly");

    // Mixed: one CANCELLED + one CONFIRMED booking → still accessible.
    const mixed = await prisma.patient.create({
      data: { firstName: "St_mixed", lastName: "Test", clinicId: null, userId: null, isActive: true },
    });
    ids.patients.push(mixed.id);
    mixedId = mixed.id;
    const bCancel = await prisma.booking.create({
      data: { patientId: mixed.id, physiotherapistId: indepPhysioId, serviceId, clinicId: null, visitType: "CLINIC_VISIT", scheduledStart: start, scheduledEnd: end, durationMinutes: 60, status: "CANCELLED" },
    });
    const bConfirm = await prisma.booking.create({
      data: { patientId: mixed.id, physiotherapistId: indepPhysioId, serviceId, clinicId: null, visitType: "CLINIC_VISIT", scheduledStart: new Date(start.getTime() + 2 * 3600 * 1000), scheduledEnd: new Date(start.getTime() + 3 * 3600 * 1000), durationMinutes: 60, status: "CONFIRMED" },
    });
    ids.bookings.push(bCancel.id, bConfirm.id);
  });

  it.each(ALLOWED)("allows access when the linking booking is %s (200)", async (status) => {
    const res = await request(app)
      .get(`/api/patients/${allowedIds[status]}`)
      .set("Authorization", `Bearer ${tokens.indepPhysio}`);
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe(allowedIds[status]);
  });

  it.each(EXCLUDED)("denies access when the linking booking is %s (403)", async (status) => {
    const res = await request(app)
      .get(`/api/patients/${excludedIds[status]}`)
      .set("Authorization", `Bearer ${tokens.indepPhysio}`);
    expect(res.status).toBe(403);
  });

  it("list excludes patients linked ONLY through an excluded status", async () => {
    const res = await request(app)
      .get("/api/patients")
      .set("Authorization", `Bearer ${tokens.indepPhysio}`);
    expect(res.status).toBe(200);
    const returnedIds: string[] = (res.body.patients ?? []).map((p: { id: string }) => p.id);
    expect(returnedIds).not.toContain(excludedOnlyId);
    for (const s of EXCLUDED) expect(returnedIds).not.toContain(excludedIds[s]);
  });

  it("a patient with another qualifying booking remains accessible despite a cancelled one (200)", async () => {
    const res = await request(app)
      .get(`/api/patients/${mixedId}`)
      .set("Authorization", `Bearer ${tokens.indepPhysio}`);
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe(mixedId);
  });
});
