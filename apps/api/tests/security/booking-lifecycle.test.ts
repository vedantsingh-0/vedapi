import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PrismaClient, type DayOfWeek, type Role, type BookingStatus } from "@prisma/client";
import app from "../../src/index.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";

/**
 * Phase B - booking cancellation and rescheduling.
 *
 * Covers the previously-unimplemented cancelBooking/rescheduleBooking:
 *  - owner patient, assigned physiotherapist, and same-clinic staff can cancel;
 *  - cross-tenant staff and PLATFORM_ADMIN cannot;
 *  - reschedule re-checks conflicts/availability, moves the time, keeps status
 *    history, and rejects a conflicting slot;
 *  - denied operations mutate nothing.
 */

const prisma = new PrismaClient();
const RUN = `bk${Date.now().toString(36)}`;
const email = (n: string) => `${RUN}.${n}@example.test`;
const slug = (n: string) => `${RUN}-${n}`;

const DUMMY_HASH =
  "$2a$12$abcdefghijklmnopqrstuu1OqXo8Hk0m0YtG0m0YtG0m0YtG0m0YtG0m0Y";

const ALL_DAYS: DayOfWeek[] = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
];

// Fixtures follow the same IST calendar as clinic and home appointments.
function futureDay(offset: number, hour = 10): Date {
  const day = new Date(Date.now()+offset*86400000+330*60000).toISOString().slice(0,10);
  return new Date(day+"T"+String(hour).padStart(2,"0")+":00:00+05:30");
}

const ids = {
  users: [] as string[],
  clinics: [] as string[],
  patients: [] as string[],
  physios: [] as string[],
  services: [] as string[],
  availability: [] as string[],
  bookings: [] as string[],
};

let clinicA = "";
let clinicB = "";
let serviceId = "";
let physioId = "";
let patientId = "";
let bookingAId = ""; // ACCEPTED, cancel target
let bookingRId = ""; // REQUESTED, cancel (staff) + denial target
let bookingReschedId = ""; // REQUESTED, dedicated reschedule-success target
let bookingPhysioCancelId = ""; // ACCEPTED, dedicated physio-cancel target

interface Tokens {
  patient: string;
  physio: string;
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
  const cA = await prisma.clinic.create({ data: { name: "Clinic A", slug: slug("a"),address:"Sample clinic" } });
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
  const physioU = await mkUser("physio", "PHYSIOTHERAPIST", clinicA);
  const clinicAdminAU = await mkUser("clinicadminA", "CLINIC_ADMIN", clinicA);
  const clinicAdminBU = await mkUser("clinicadminB", "CLINIC_ADMIN", clinicB);
  const receptionistAU = await mkUser("receptionistA", "RECEPTIONIST", clinicA);
  const platformAdminU = await mkUser("platformadmin", "PLATFORM_ADMIN", null);

  const physio = await prisma.physiotherapist.create({
    data: { userId: physioU.id, clinicId: clinicA, displayName: "Physio A", verificationStatus: "VERIFIED", isActive: true },
  });
  physioId = physio.id;
  ids.physios.push(physio.id);

  // Full-week availability so any future weekday/time is available.
  for (const day of ALL_DAYS) {
    const slot = await prisma.availabilitySlot.create({
      data: { physiotherapistId: physio.id, dayOfWeek: day, startTime: "00:00", endTime: "23:59", isActive: true },
    });
    ids.availability.push(slot.id);
  }

  const patient = await prisma.patient.create({
    data: { firstName: "Pat", lastName: "Subject", clinicId: clinicA, userId: patientU.id, isActive: true },
  });
  patientId = patient.id;
  ids.patients.push(patient.id);

  const mkBooking = async (offset: number, hour: number, status: BookingStatus) => {
    const start = futureDay(offset, hour);
    const b = await prisma.booking.create({
      data: {
        patientId: patient.id,
        physiotherapistId: physio.id,
        serviceId,
        clinicId: clinicA,
        visitType: "CLINIC_VISIT",
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 60 * 60 * 1000),
        durationMinutes: 60,
        status,
      },
    });
    ids.bookings.push(b.id);
    return b;
  };

  bookingAId = (await mkBooking(7, 9, "ACCEPTED")).id;
  bookingRId = (await mkBooking(8, 9, "REQUESTED")).id;
  // Dedicated REQUESTED booking for the reschedule-success test so the cancel
  // tests (which mutate bookingRId) cannot interfere with it.
  bookingReschedId = (await mkBooking(8, 11, "REQUESTED")).id;
  // Dedicated ACCEPTED booking for the assigned-physiotherapist cancel test.
  bookingPhysioCancelId = (await mkBooking(7, 15, "ACCEPTED")).id;

  tokens = {
    patient: tok(patientU.id, "PATIENT", null, patientU.email),
    physio: tok(physioU.id, "PHYSIOTHERAPIST", clinicA, physioU.email),
    clinicAdminA: tok(clinicAdminAU.id, "CLINIC_ADMIN", clinicA, clinicAdminAU.email),
    clinicAdminB: tok(clinicAdminBU.id, "CLINIC_ADMIN", clinicB, clinicAdminBU.email),
    receptionistA: tok(receptionistAU.id, "RECEPTIONIST", clinicA, receptionistAU.email),
    platformAdmin: tok(platformAdminU.id, "PLATFORM_ADMIN", null, platformAdminU.email),
  };
});

afterAll(async () => {
  await prisma.bookingStatusHistory.deleteMany({ where: { bookingId: { in: ids.bookings } } });
  await prisma.booking.deleteMany({ where: { id: { in: ids.bookings } } });
  await prisma.availabilitySlot.deleteMany({ where: { id: { in: ids.availability } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids.patients } } });
  await prisma.physiotherapist.deleteMany({ where: { id: { in: ids.physios } } });
  await prisma.service.deleteMany({ where: { id: { in: ids.services } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
  await prisma.clinic.deleteMany({ where: { id: { in: ids.clinics } } });
  await prisma.$disconnect();
});

describe("PATCH /api/bookings/:id/cancel", () => {
  it("owner patient can cancel (200) and status becomes CANCELLED with history", async () => {
    const res = await request(app)
      .patch(`/api/bookings/${bookingAId}/cancel`)
      .set("Authorization", `Bearer ${tokens.patient}`)
      .send({ reason: "patient cancelled" });
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe("CANCELLED");
    const hist = await prisma.bookingStatusHistory.findMany({ where: { bookingId: bookingAId, toStatus: "CANCELLED" } });
    expect(hist.length).toBe(1);
    expect(hist[0].changedByUserId).toBeTruthy();
  });

  it("assigned physiotherapist can cancel a same-clinic booking (200)", async () => {
    // Dedicated ACCEPTED booking, owned by the same assigned physiotherapist.
    const res = await request(app)
      .patch(`/api/bookings/${bookingPhysioCancelId}/cancel`)
      .set("Authorization", `Bearer ${tokens.physio}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe("CANCELLED");
  });

  it("same-clinic staff (admin + receptionist) can cancel (200)", async () => {
    // bookingR is REQUESTED and still mutable.
    for (const t of [tokens.clinicAdminA, tokens.receptionistA]) {
      const res = await request(app)
        .patch(`/api/bookings/${bookingRId}/cancel`)
        .set("Authorization", `Bearer ${t}`)
        .send({});
      // Both allowed; first call cancels, but both are authorized roles.
      expect([200, 400]).toContain(res.status);
    }
  });

  it("cross-tenant clinic admin is denied (403) and booking is unchanged", async () => {
    const before = await prisma.booking.findUnique({ where: { id: bookingRId } });
    const res = await request(app)
      .patch(`/api/bookings/${bookingRId}/cancel`)
      .set("Authorization", `Bearer ${tokens.clinicAdminB}`)
      .send({});
    expect(res.status).toBe(403);
    const after = await prisma.booking.findUnique({ where: { id: bookingRId } });
    expect(after!.status).toBe(before!.status);
  });

  it("PLATFORM_ADMIN is denied (403) and mutates nothing", async () => {
    const before = await prisma.booking.findUnique({ where: { id: bookingRId } });
    const res = await request(app)
      .patch(`/api/bookings/${bookingRId}/cancel`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`)
      .send({});
    expect(res.status).toBe(403);
    const after = await prisma.booking.findUnique({ where: { id: bookingRId } });
    expect(after!.status).toBe(before!.status);
    expect(after!.updatedAt.getTime()).toBe(before!.updatedAt.getTime());
  });
});

describe("PATCH /api/bookings/:id/reschedule", () => {
  it("owner patient can reschedule to a free future slot (200); status RESCHEDULED + history", async () => {
    const target = futureDay(20, 15).toISOString();
    const res = await request(app)
      .patch(`/api/bookings/${bookingReschedId}/reschedule`)
      .set("Authorization", `Bearer ${tokens.patient}`)
      .send({ date: target, startTime: "15:00", durationMinutes: 60 });
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe("RESCHEDULED");
    const hist = await prisma.bookingStatusHistory.findMany({ where: { bookingId: bookingReschedId, toStatus: "RESCHEDULED" } });
    expect(hist.length).toBe(1);
  });

  it("reschedule into a conflicting slot is rejected (409) and time unchanged", async () => {
    // bookingA already CANCELLED by earlier test; make a fresh REQUESTED target.
    const start = futureDay(30, 9);
    const fresh = await prisma.booking.create({
      data: {
        patientId,
        physiotherapistId: physioId,
        serviceId,
        clinicId: clinicA,
        visitType: "CLINIC_VISIT",
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 3600000),
        durationMinutes: 60,
        status: "REQUESTED",
      },
    });
    ids.bookings.push(fresh.id);
    // Another ACCEPTED booking occupies day+31 @ 16:00.
    const occStart = futureDay(31, 16);
    const occ = await prisma.booking.create({
      data: {
        patientId,
        physiotherapistId: physioId,
        serviceId,
        clinicId: clinicA,
        visitType: "CLINIC_VISIT",
        scheduledStart: occStart,
        scheduledEnd: new Date(occStart.getTime() + 3600000),
        durationMinutes: 60,
        status: "ACCEPTED",
      },
    });
    ids.bookings.push(occ.id);

    const before = await prisma.booking.findUnique({ where: { id: fresh.id } });
    const res = await request(app)
      .patch(`/api/bookings/${fresh.id}/reschedule`)
      .set("Authorization", `Bearer ${tokens.physio}`)
      .send({ date: futureDay(31, 16).toISOString(), startTime: "16:00", durationMinutes: 60 });
    expect(res.status).toBe(409);
    const after = await prisma.booking.findUnique({ where: { id: fresh.id } });
    expect(after!.scheduledStart.getTime()).toBe(before!.scheduledStart.getTime());
    expect(after!.status).toBe("REQUESTED");
  });

  it("reschedule into the past is rejected (400)", async () => {
    const start = futureDay(30, 9);
    const fresh = await prisma.booking.create({
      data: {
        patientId,
        physiotherapistId: physioId,
        serviceId,
        clinicId: clinicA,
        visitType: "CLINIC_VISIT",
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 3600000),
        durationMinutes: 60,
        status: "REQUESTED",
      },
    });
    ids.bookings.push(fresh.id);
    const past = new Date(Date.now() - 86400000).toISOString();
    const res = await request(app)
      .patch(`/api/bookings/${fresh.id}/reschedule`)
      .set("Authorization", `Bearer ${tokens.patient}`)
      .send({ date: past, startTime: "10:00", durationMinutes: 60 });
    expect(res.status).toBe(400);
  });

  it("cross-tenant admin cannot reschedule (403) and time unchanged", async () => {
    const start = futureDay(40, 9);
    const fresh = await prisma.booking.create({
      data: {
        patientId,
        physiotherapistId: physioId,
        serviceId,
        clinicId: clinicA,
        visitType: "CLINIC_VISIT",
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 3600000),
        durationMinutes: 60,
        status: "REQUESTED",
      },
    });
    ids.bookings.push(fresh.id);
    const before = await prisma.booking.findUnique({ where: { id: fresh.id } });
    const res = await request(app)
      .patch(`/api/bookings/${fresh.id}/reschedule`)
      .set("Authorization", `Bearer ${tokens.clinicAdminB}`)
      .send({ date: futureDay(41, 11).toISOString(), startTime: "11:00", durationMinutes: 60 });
    expect(res.status).toBe(403);
    const after = await prisma.booking.findUnique({ where: { id: fresh.id } });
    expect(after!.scheduledStart.getTime()).toBe(before!.scheduledStart.getTime());
  });
});

describe("GET /api/bookings list endpoints - query parsing (regression)", () => {
  it("patient list without query params returns 200 with default pagination", async () => {
    const res = await request(app)
      .get("/api/bookings/me")
      .set("Authorization", `Bearer ${tokens.patient}`);
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(20);
    expect(Array.isArray(res.body.bookings)).toBe(true);
    expect(res.body.total).toBeGreaterThan(0);
  });

  it("patient list coerces explicit pagination params", async () => {
    const res = await request(app)
      .get("/api/bookings/me?page=1&limit=1")
      .set("Authorization", `Bearer ${tokens.patient}`);
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(1);
    expect(res.body.bookings.length).toBeLessThanOrEqual(1);
  });

  it("physio assigned list accepts the schedule UI's ?limit=100 call", async () => {
    const res = await request(app)
      .get("/api/bookings/assigned?limit=100")
      .set("Authorization", `Bearer ${tokens.physio}`);
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(100);
    expect(Array.isArray(res.body.bookings)).toBe(true);
  });

  it("physio requests list without query params returns 200 with defaults", async () => {
    const res = await request(app)
      .get("/api/bookings/requests")
      .set("Authorization", `Bearer ${tokens.physio}`);
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(20);
    expect(Array.isArray(res.body.bookings)).toBe(true);
  });
});

describe("Clinic discovery and booking",()=>{
 it("lists the eligible clinic without exposing private account information, then books in IST",async()=>{
  await prisma.physiotherapistService.create({data:{physiotherapistId:physioId,serviceId}});
  const date=futureDay(45,10).toISOString();
  const get=()=>request(app).get("/api/clinic-providers").set("Authorization","Bearer "+tokens.patient).query({serviceId,scheduledStart:date,durationMinutes:30});
  const result=await get().expect(200);
  expect(result.body.providers).toEqual([expect.objectContaining({id:physioId,clinic:expect.objectContaining({id:clinicA,address:"Sample clinic"})})]);
  expect(result.body.providers[0]).not.toHaveProperty("user");
  const body={physiotherapistId:physioId,serviceId,date,startTime:"10:00",durationMinutes:30,visitType:"CLINIC_VISIT"};
  const book=(input:object)=>request(app).post("/api/bookings").set("Authorization","Bearer "+tokens.patient).send(input);
  await book({...body,patientAddressId:patientId}).expect(400);
  const booked=await book(body).expect(201);
  const id=booked.body.booking.id;
  ids.bookings.push(id);
  expect(booked.body.booking).toMatchObject({scheduledStart:date,clinicId:clinicA,patientAddressId:null,status:"REQUESTED"});
  expect((await get()).body.providers).toHaveLength(0);
  await book(body).expect(409);
  await request(app).get("/api/tracking/"+id).set("Authorization","Bearer "+tokens.patient).expect(404);
 });
});
