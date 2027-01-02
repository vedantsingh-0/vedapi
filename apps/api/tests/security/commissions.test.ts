import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaClient, type Role, type BookingStatus } from "@prisma/client";
import request from "supertest";
import app from "../../src/index.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";

const db = new PrismaClient();
const run = randomUUID();
const users: string[] = [];
const clinics: string[] = [];
let admin: string,
  patient: string,
  clinician: string,
  desk: string,
  other: string,
  calls: string;
let serviceId: string,
  first: string,
  second: string,
  pending: string,
  cancelled: string,
  unpriced: string;
const path = "/api/visit-fees";
const read = (token: string, query = "") =>
  request(app)
    .get(path + query)
    .set("Authorization", "Bearer " + token);
const write = (id: string, body: object, token = admin) =>
  request(app)
    .post(path + "/" + id)
    .set("Authorization", "Bearer " + token)
    .send(body);
async function account(
  role: Role,
  clinicId: string | null,
  callDeskOnly = false,
) {
  const email = randomUUID() + "@example.test";
  const user = await db.user.create({
    data: {
      role,
      clinicId,
      email,
      name: role,
      passwordHash: "fixture",
      accountStatus: "ACTIVE",
      callDeskOnly,
    },
  });
  users.push(user.id);
  return {
    id: user.id,
    token: generateAccessToken({ sub: user.id, email, role, clinicId }),
  };
}
beforeAll(async () => {
  for (const slug of [run, run + "-other"]) {
    clinics.push((await db.clinic.create({ data: { name: slug, slug } })).id);
  }
  const clinicId = clinics[0];
  admin = (await account("PLATFORM_ADMIN", null)).token;
  desk = (await account("RECEPTIONIST", clinicId)).token;
  calls = (await account("RECEPTIONIST", clinicId, true)).token;
  other = (await account("RECEPTIONIST", clinics[1])).token;
  const p = await account("PATIENT", clinicId);
  const c = await account("PHYSIOTHERAPIST", clinicId);
  patient = p.token;
  clinician = c.token;
  const person = await db.patient.create({
    data: { userId: p.id, clinicId, firstName: "Test", lastName: "Patient" },
  });
  const provider = await db.physiotherapist.create({
    data: {
      userId: c.id,
      clinicId,
      displayName: run,
      verificationStatus: "VERIFIED",
      isActive: true,
    },
  });
  serviceId = (
    await db.service.create({
      data: { name: run, slug: run, visitType: "CLINIC_VISIT" },
    })
  ).id;
  async function visit(status: BookingStatus, slot: number) {
    const scheduledStart = new Date(Date.UTC(2027, 0, 31, 17 + slot));
    return (
      await db.booking.create({
        data: {
          patientId: person.id,
          physiotherapistId: provider.id,
          clinicId,
          serviceId,
          visitType: "CLINIC_VISIT",
          scheduledStart,
          scheduledEnd: new Date(+scheduledStart + 3600000),
          durationMinutes: 60,
          status,
        },
      })
    ).id;
  }
  first = await visit("COMPLETED", 0);
  second = await visit("COMPLETED", 1);
  pending = await visit("CONFIRMED", 2);
  cancelled = await visit("CANCELLED", 3);
  unpriced = await visit("COMPLETED", 4);
});
afterAll(async () => {
  await db.commissionEntry.deleteMany({ where: { actorId: { in: users } } });
  if (serviceId) await db.booking.deleteMany({ where: { serviceId } });
  await db.physiotherapist.deleteMany({ where: { userId: { in: users } } });
  await db.patient.deleteMany({ where: { userId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  if (serviceId) await db.service.delete({ where: { id: serviceId } });
  await db.clinic.deleteMany({ where: { id: { in: clinics } } });
  await db.$disconnect();
});
const fee = (amount: number, version = 0) => ({ kind: "FEE", amount, version });
const cash = (amount: number, version: number) => ({
  kind: "PAYMENT",
  amount,
  version,
  method: "CASH",
});
it("limits fee entry to the assigned clinic and blocks unauthorised access", async () => {
  await request(app).get(path).expect(401);
  for (const token of [clinician, patient, calls]) {
    await read(token, "?view=upcoming").expect(403);
    await write(pending, fee(70000), token).expect(403);
  }
  await read(desk).expect(403);
  await read(desk, "?view=upcoming&export=csv").expect(403);
  await write(pending, cash(100, 0), desk).expect(403);
  await write(pending, fee(70000), other).expect(404);
  expect((await read(other, "?view=upcoming").expect(200)).body.items).toEqual(
    [],
  );
  await write(pending, fee(70000), desk).expect(204);
  await write(pending, fee(80000, 1), desk).expect(403);
  const result = await read(desk, "?view=upcoming").expect(200);
  expect(result.body.items[0]).toMatchObject({ id: pending, fee: 70000 });
  expect(result.body.items[0]).not.toHaveProperty("entries");
  await write(pending, cash(5000, 1)).expect(409);
  await write(cancelled, fee(70000)).expect(404);
});
it("derives one row per completed visit and distinguishes an unknown fee from zero", async () => {
  await write(first, fee(70000)).expect(204);
  await write(second, fee(90000)).expect(204);
  await write(second, { ...cash(18000, 1), method: "UPI" }).expect(400);
  await write(second, {
    ...cash(18000, 1),
    method: "UPI",
    reference: "TEST-02",
  }).expect(204);
  const report = await read(admin, "?search=" + run).expect(200);
  expect(report.body.items).toHaveLength(3);
  expect(report.body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: first,
        commission: 14000,
        paid: 0,
        due: 14000,
      }),
      expect.objectContaining({
        id: second,
        commission: 18000,
        paid: 18000,
        due: 0,
      }),
      expect.objectContaining({
        id: unpriced,
        fee: null,
        commission: null,
        due: null,
      }),
    ]),
  );
  expect(
    (await read(admin, "?search=" + run + "&month=2027-01").expect(200)).body
      .items,
  ).toHaveLength(2);
  expect(
    (await read(admin, "?search=" + run + "&month=2027-02").expect(200)).body
      .items,
  ).toHaveLength(1);
  await db.booking.update({
    where: { id: pending },
    data: { status: "COMPLETED" },
  });
  const completed = await read(admin, "?search=" + pending).expect(200);
  expect(completed.body.items).toHaveLength(1);
  expect(completed.body.items[0]).toMatchObject({
    commission: 14000,
    paid: 0,
    due: 14000,
  });
});
it("rejects duplicate and excessive payments, then preserves corrections", async () => {
  const results = await Promise.all([
    write(first, cash(5000, 1)),
    write(first, cash(5000, 1)),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
  await write(first, cash(9001, 2)).expect(409);
  await write(first, cash(-1, 2)).expect(400);
  await write(first, fee(20000, 2)).expect(403);
  await write(first, { ...fee(20000, 2), reason: "Incorrect charge" }).expect(
    409,
  );
  const partial = await read(admin, "?search=" + first).expect(200);
  expect(partial.body.items[0]).toMatchObject({ paid: 5000, due: 9000 });
  const reversal = {
    kind: "REVERSAL",
    reason: "Incorrect payment",
    reverses: 2,
    version: 2,
  };
  await write(first, reversal).expect(204);
  await write(first, { ...reversal, version: 3 }).expect(409);
  await write(first, { ...fee(90000, 3), reason: "Corrected price" }).expect(
    204,
  );
  const corrected = await read(admin, "?search=" + first).expect(200);
  expect(corrected.body.items[0]).toMatchObject({
    commission: 18000,
    paid: 0,
    due: 18000,
    version: 4,
  });
  expect(
    corrected.body.items[0].entries.map((e: { kind: string }) => e.kind),
  ).toEqual(["FEE", "PAYMENT", "REVERSAL", "FEE"]);
});
