import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PrismaClient, type Role, type BookingStatus } from "@prisma/client";
import app from "../../src/index.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";

/**
 * Phase 2C Stage A — platform-admin access-gap regression tests.
 *
 * Closes the confirmed gaps WITHOUT expanding permissions:
 *  - GET /api/bookings/:id: PLATFORM_ADMIN must NOT read booking PII.
 *    Patient-self / assigned-physiotherapist / clinic-tenant access preserved.
 *  - GET /api/home-visits/eligible-providers: PLATFORM_ADMIN must NOT probe
 *    arbitrary patient addresses; cross-patient / cross-clinic address IDs are
 *    rejected. A patient may only resolve their own address.
 *  - PATCH /api/home-visits/:id/assign and /cancel: PLATFORM_ADMIN is denied;
 *    patient-owner, assigned-physiotherapist, and clinic-scoped workflows work.
 *  - Every denied operation returns 403 and mutates NOTHING.
 *
 * Runs against the dedicated, guarded test database (physioflow_test). All
 * fixtures are created and torn down here; tokens are minted in-process.
 */

const prisma = new PrismaClient();

const RUN = `p2c${Date.now().toString(36)}`;
const email = (n: string) => `${RUN}.${n}@example.test`;
const slug = (n: string) => `${RUN}-${n}`;

// Dummy bcrypt-shaped hash — never verified, never printed.
const DUMMY_HASH =
  "$2a$12$abcdefghijklmnopqrstuu1OqXo8Hk0m0YtG0m0YtG0m0YtG0m0YtG0m0Y"; // 60 chars

const ALL_DAYS = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

// A stable point well inside every service area + availability window.
const ADDR_LAT = 25.2811;
const ADDR_LNG = 82.9972;

function futureDay(offsetDays: number, hour = 10): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
}

const ids = {
  users: [] as string[],
  clinics: [] as string[],
  patients: [] as string[],
  addresses: [] as string[],
  physios: [] as string[],
  services: [] as string[],
  physioServices: [] as string[],
  serviceAreas: [] as string[],
  availabilitySlots: [] as string[],
  bookings: [] as string[],
  homeVisits: [] as string[],
};

let clinicA = "";
let clinicB = "";
let serviceId = ""; // HOME_VISIT service
let clinicPhysioId = ""; // = booking.physiotherapistId (assigned physio)
let assignTargetId = ""; // eligible assign target (distinct from booking physio)
let patient1Id = "";
let patient2Id = "";
let addr1Id = "";
let addr2Id = "";

let bookingReadId = ""; // for GET /:id
let hvPatientBookingId = ""; // patient assign + cancel
let hvClinicBookingId = ""; // clinic assign + physio cancel
let hvDenyCancelBookingId = ""; // PLATFORM_ADMIN cancel denial (no mutation)
let denyAssignBookingId = ""; // assign denials (no mutation)

interface Tokens {
  patient1: string;
  patient2: string;
  clinicPhysio: string;
  assignTarget: string;
  clinicAdminA: string;
  clinicAdminB: string;
  receptionistA: string;
  platformAdmin: string;
}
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

  const svc = await prisma.service.create({
    data: { name: `Home Physio ${RUN}`, slug: slug("svc"), visitType: "HOME_VISIT", isActive: true },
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

  const p1u = await mkUser("patient1", "PATIENT", null);
  const p2u = await mkUser("patient2", "PATIENT", null);
  const clinicPhysioU = await mkUser("clinicphysio", "PHYSIOTHERAPIST", clinicA);
  const assignTargetU = await mkUser("assigntarget", "PHYSIOTHERAPIST", clinicA);
  const clinicAdminAU = await mkUser("clinicadminA", "CLINIC_ADMIN", clinicA);
  const clinicAdminBU = await mkUser("clinicadminB", "CLINIC_ADMIN", clinicB);
  const receptionistAU = await mkUser("receptionistA", "RECEPTIONIST", clinicA);
  const platformAdminU = await mkUser("platformadmin", "PLATFORM_ADMIN", null);

  const clinicPhysio = await prisma.physiotherapist.create({
    data: { userId: clinicPhysioU.id, clinicId: clinicA, displayName: "Clinic Physio", verificationStatus: "VERIFIED", isActive: true },
  });
  const assignTarget = await prisma.physiotherapist.create({
    data: { userId: assignTargetU.id, clinicId: clinicA, displayName: "Assign Target", verificationStatus: "VERIFIED", isActive: true },
  });
  clinicPhysioId = clinicPhysio.id;
  assignTargetId = assignTarget.id;
  ids.physios.push(clinicPhysio.id, assignTarget.id);

  // assignTarget offers the service + has a matching service area + full-week availability.
  const ps = await prisma.physiotherapistService.create({
    data: { physiotherapistId: assignTarget.id, serviceId, isActive: true },
  });
  ids.physioServices.push(ps.id);

  const sa = await prisma.serviceArea.create({
    data: {
      physiotherapistId: assignTarget.id,
      name: `Area ${RUN}`,
      city: "Varanasi",
      state: "UP",
      postalCode: "221005",
      latitude: ADDR_LAT,
      longitude: ADDR_LNG,
      radiusKm: 50,
      isActive: true,
    },
  });
  ids.serviceAreas.push(sa.id);

  for (const day of ALL_DAYS) {
    const slot = await prisma.availabilitySlot.create({
      data: { physiotherapistId: assignTarget.id, dayOfWeek: day, startTime: "00:00", endTime: "23:59", isActive: true },
    });
    ids.availabilitySlots.push(slot.id);
  }

  const mkPatient = async (n: string, clinicId: string | null, userId: string | null) => {
    const p = await prisma.patient.create({
      data: { firstName: n, lastName: "Subject", clinicId, userId, isActive: true, phone: "+1000", email: email(`${n}-record`) },
    });
    ids.patients.push(p.id);
    return p;
  };

  const p1 = await mkPatient("Pii", clinicA, p1u.id);
  const p2 = await mkPatient("Other", clinicB, p2u.id);
  patient1Id = p1.id;
  patient2Id = p2.id;

  const a1 = await prisma.patientAddress.create({
    data: { patientId: p1.id, label: "Home", addressLine1: "1 St", locality: "Nagwa", city: "Varanasi", state: "UP", postalCode: "221005", latitude: ADDR_LAT, longitude: ADDR_LNG },
  });
  const a2 = await prisma.patientAddress.create({
    data: { patientId: p2.id, label: "Home", addressLine1: "2 St", locality: "Nagwa", city: "Varanasi", state: "UP", postalCode: "221005", latitude: ADDR_LAT, longitude: ADDR_LNG },
  });
  addr1Id = a1.id;
  addr2Id = a2.id;
  ids.addresses.push(a1.id, a2.id);

  const mkBooking = async (
    patientId: string,
    offset: number,
    status: BookingStatus,
    visitType: "HOME_VISIT" | "CLINIC_VISIT" = "HOME_VISIT",
    patientAddressId: string | null = addr1Id,
  ) => {
    const start = futureDay(offset);
    const b = await prisma.booking.create({
      data: {
        patientId,
        physiotherapistId: clinicPhysioId,
        serviceId,
        patientAddressId,
        clinicId: clinicA,
        visitType,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 60 * 60 * 1000),
        durationMinutes: 60,
        status,
      },
    });
    ids.bookings.push(b.id);
    return b;
  };

  // Booking for GET /:id tests (read does no visit-type validation).
  bookingReadId = (await mkBooking(patient1Id, 30, "CONFIRMED", "CLINIC_VISIT", null)).id;

  hvPatientBookingId = (await mkBooking(patient1Id, 7, "REQUESTED")).id;
  hvClinicBookingId = (await mkBooking(patient1Id, 8, "REQUESTED")).id;

  // A pre-existing ASSIGNED home visit for the PLATFORM_ADMIN cancel denial.
  const denyCancelBooking = await mkBooking(patient1Id, 9, "ACCEPTED");
  hvDenyCancelBookingId = denyCancelBooking.id;
  const denyCancelHv = await prisma.homeVisit.create({
    data: { bookingId: denyCancelBooking.id, status: "ASSIGNED", assignedAt: new Date() },
  });
  ids.homeVisits.push(denyCancelHv.id);

  // A REQUESTED home-visit booking (no HomeVisit row) for assign denials.
  denyAssignBookingId = (await mkBooking(patient1Id, 10, "REQUESTED")).id;

  tokens = {
    patient1: tok(p1u.id, "PATIENT", null, p1u.email),
    patient2: tok(p2u.id, "PATIENT", null, p2u.email),
    clinicPhysio: tok(clinicPhysioU.id, "PHYSIOTHERAPIST", clinicA, clinicPhysioU.email),
    assignTarget: tok(assignTargetU.id, "PHYSIOTHERAPIST", clinicA, assignTargetU.email),
    clinicAdminA: tok(clinicAdminAU.id, "CLINIC_ADMIN", clinicA, clinicAdminAU.email),
    clinicAdminB: tok(clinicAdminBU.id, "CLINIC_ADMIN", clinicB, clinicAdminBU.email),
    receptionistA: tok(receptionistAU.id, "RECEPTIONIST", clinicA, receptionistAU.email),
    platformAdmin: tok(platformAdminU.id, "PLATFORM_ADMIN", null, platformAdminU.email),
  };
});

afterAll(async () => {
  // FK-safe teardown order.
  await prisma.homeVisit.deleteMany({ where: { id: { in: ids.homeVisits } } });
  await prisma.booking.deleteMany({ where: { id: { in: ids.bookings } } });
  await prisma.patientAddress.deleteMany({ where: { id: { in: ids.addresses } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids.patients } } });
  await prisma.availabilitySlot.deleteMany({ where: { id: { in: ids.availabilitySlots } } });
  await prisma.serviceArea.deleteMany({ where: { id: { in: ids.serviceAreas } } });
  await prisma.physiotherapistService.deleteMany({ where: { id: { in: ids.physioServices } } });
  await prisma.physiotherapist.deleteMany({ where: { id: { in: ids.physios } } });
  await prisma.service.deleteMany({ where: { id: { in: ids.services } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
  await prisma.clinic.deleteMany({ where: { id: { in: ids.clinics } } });
  await prisma.$disconnect();
});

// ---------------------------------------------------------------------------
// 1. GET /api/bookings/:id — PLATFORM_ADMIN cannot read booking PII
// ---------------------------------------------------------------------------
describe("GET /api/bookings/:id — platform-admin PII gap closed", () => {
  it("PLATFORM_ADMIN CANNOT read a booking (403, no booking data)", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingReadId}`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe("FORBIDDEN");
    expect(res.body.booking).toBeUndefined();
  });

  it("denied platform-admin read mutates nothing (booking unchanged)", async () => {
    const before = await prisma.booking.findUnique({ where: { id: bookingReadId } });
    await request(app)
      .get(`/api/bookings/${bookingReadId}`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    const after = await prisma.booking.findUnique({ where: { id: bookingReadId } });
    expect(after!.status).toBe(before!.status);
    expect(after!.updatedAt.getTime()).toBe(before!.updatedAt.getTime());
  });

  it("patient CAN read own booking incl. PII (200) [legit workflow]", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingReadId}`)
      .set("Authorization", `Bearer ${tokens.patient1}`);
    expect(res.status).toBe(200);
    expect(res.body.booking.id).toBe(bookingReadId);
    expect(res.body.booking.patient.firstName).toBe("Pii");
  });

  it("assigned physiotherapist CAN read the booking (200) [legit workflow]", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingReadId}`)
      .set("Authorization", `Bearer ${tokens.clinicPhysio}`);
    expect(res.status).toBe(200);
    expect(res.body.booking.id).toBe(bookingReadId);
  });

  it("clinic-scoped staff (admin + receptionist) CAN read a same-clinic booking (200)", async () => {
    for (const t of [tokens.clinicAdminA, tokens.receptionistA]) {
      const res = await request(app)
        .get(`/api/bookings/${bookingReadId}`)
        .set("Authorization", `Bearer ${t}`);
      expect(res.status).toBe(200);
    }
  });

  it("a different patient CANNOT read another patient's booking (403)", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingReadId}`)
      .set("Authorization", `Bearer ${tokens.patient2}`);
    expect(res.status).toBe(403);
  });

  it("clinic staff of a DIFFERENT clinic CANNOT read the booking (403)", async () => {
    const res = await request(app)
      .get(`/api/bookings/${bookingReadId}`)
      .set("Authorization", `Bearer ${tokens.clinicAdminB}`);
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// 2. GET /eligible-providers — address probing closed
// ---------------------------------------------------------------------------
describe("GET /api/home-visits/eligible-providers — address authorization", () => {
  const q = (addressId: string) =>
    `?serviceId=${serviceId}&patientAddressId=${addressId}&scheduledStart=${futureDay(20).toISOString()}&durationMinutes=60`;

  it("PLATFORM_ADMIN CANNOT probe patient addresses (403)", async () => {
    const res = await request(app)
      .get(`/api/home-visits/eligible-providers${q(addr1Id)}`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect(res.status).toBe(403);
    expect(res.body.providers).toBeUndefined();
  });

  it("patient CAN resolve providers for their OWN address (200, >=1 provider) [legit workflow]", async () => {
    const res = await request(app)
      .get(`/api/home-visits/eligible-providers${q(addr1Id)}`)
      .set("Authorization", `Bearer ${tokens.patient1}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThanOrEqual(1);
  });


// ---------------------------------------------------------------------------
// 3. PATCH /:id/assign — PLATFORM_ADMIN denied; legit workflows preserved
// ---------------------------------------------------------------------------
describe("PATCH /api/home-visits/:id/assign — platform-admin denied", () => {
  it("PLATFORM_ADMIN CANNOT assign (403) and nothing is mutated", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${denyAssignBookingId}/assign`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`)
      .send({ physiotherapistId: assignTargetId });
    expect(res.status).toBe(403);
    const b = await prisma.booking.findUnique({ where: { id: denyAssignBookingId } });
    expect(b!.status).toBe("REQUESTED");
    const hv = await prisma.homeVisit.findUnique({ where: { bookingId: denyAssignBookingId } });
    expect(hv).toBeNull();
  });

  it("a patient CANNOT assign another patient's home visit (403) and nothing is mutated", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${denyAssignBookingId}/assign`)
      .set("Authorization", `Bearer ${tokens.patient2}`)
      .send({ physiotherapistId: assignTargetId });
    expect(res.status).toBe(403);
    const b = await prisma.booking.findUnique({ where: { id: denyAssignBookingId } });
    expect(b!.status).toBe("REQUESTED");
    expect(await prisma.homeVisit.findUnique({ where: { bookingId: denyAssignBookingId } })).toBeNull();
  });

  it("clinic staff of another clinic CANNOT assign (403) and nothing is mutated", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${denyAssignBookingId}/assign`)
      .set("Authorization", `Bearer ${tokens.clinicAdminB}`)
      .send({ physiotherapistId: assignTargetId });
    expect(res.status).toBe(403);
    const b = await prisma.booking.findUnique({ where: { id: denyAssignBookingId } });
    expect(b!.status).toBe("REQUESTED");
  });

  it("patient (owner) CAN assign an eligible provider (201) [legit workflow]", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${hvPatientBookingId}/assign`)
      .set("Authorization", `Bearer ${tokens.patient1}`)
      .send({ physiotherapistId: assignTargetId });
    expect(res.status).toBe(201);
    expect(res.body.homeVisit.status).toBe("ASSIGNED");
  });

  it("clinic admin CAN assign within its own clinic (201) [legit workflow]", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${hvClinicBookingId}/assign`)
      .set("Authorization", `Bearer ${tokens.clinicAdminA}`)
      .send({ physiotherapistId: assignTargetId });
    expect(res.status).toBe(201);
    expect(res.body.homeVisit.status).toBe("ASSIGNED");
  });
});

// ---------------------------------------------------------------------------
// 4. PATCH /:id/cancel — PLATFORM_ADMIN denied; legit workflows preserved
// ---------------------------------------------------------------------------
describe("PATCH /api/home-visits/:id/cancel — platform-admin denied", () => {
  it("PLATFORM_ADMIN CANNOT cancel (403) and the home visit stays ASSIGNED", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${hvDenyCancelBookingId}/cancel`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`)
      .send({ reason: "no" });
    expect(res.status).toBe(403);
    const hv = await prisma.homeVisit.findUnique({ where: { bookingId: hvDenyCancelBookingId } });
    expect(hv!.status).toBe("ASSIGNED");
    const b = await prisma.booking.findUnique({ where: { id: hvDenyCancelBookingId } });
    expect(b!.status).toBe("ACCEPTED");
  });

  it("patient (owner) CAN cancel their assigned home visit (200) [legit workflow]", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${hvPatientBookingId}/cancel`)
      .set("Authorization", `Bearer ${tokens.patient1}`)
      .send({ reason: "changed plans" });
    expect(res.status).toBe(200);
    expect(res.body.homeVisit.status).toBe("CANCELLED");
  });

  it("only the newly assigned physiotherapist can cancel after reassignment", async () => {
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: hvClinicBookingId } });
    expect(booking.physiotherapistId).toBe(assignTargetId);
    const cancel = (token: string) => request(app)
      .patch(`/api/home-visits/${hvClinicBookingId}/cancel`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "provider unavailable" });
    expect((await cancel(tokens.clinicPhysio)).status).toBe(403);
    const res = await cancel(tokens.assignTarget);
    expect(res.status).toBe(200);
    expect(res.body.homeVisit.status).toBe("CANCELLED");
  });

  it("an unrelated patient CANNOT cancel another patient's home visit (403)", async () => {
    const res = await request(app)
      .patch(`/api/home-visits/${hvDenyCancelBookingId}/cancel`)
      .set("Authorization", `Bearer ${tokens.patient2}`)
      .send({ reason: "no" });
    expect(res.status).toBe(403);
    const hv = await prisma.homeVisit.findUnique({ where: { bookingId: hvDenyCancelBookingId } });
    expect(hv!.status).toBe("ASSIGNED");
  });
});

  it("patient CANNOT use ANOTHER patient's address (403 ADDRESS_ACCESS_DENIED)", async () => {
    const res = await request(app)
      .get(`/api/home-visits/eligible-providers${q(addr2Id)}`)
      .set("Authorization", `Bearer ${tokens.patient1}`);
    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe("ADDRESS_ACCESS_DENIED");
  });

  it("clinic staff CANNOT use an address belonging to a patient in another clinic (403)", async () => {
    const res = await request(app)
      .get(`/api/home-visits/eligible-providers${q(addr2Id)}`)
      .set("Authorization", `Bearer ${tokens.clinicAdminA}`);
    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe("FORBIDDEN");
  });
});
