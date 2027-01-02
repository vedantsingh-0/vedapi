// Run only against a disposable loopback database and the local staging server.
import { PrismaClient } from "@prisma/client";
import { generateAccessToken } from "../dist/modules/auth/utils/tokens.js";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55432");
assert.match(url.pathname, /^\/vedapi_load_[a-f0-9]{10}$/);
const db = new PrismaClient();
const origin = "http://127.0.0.1:4147";
const auth = Buffer.from(
  "vedapi:" + process.env.VEDAPI_STAGING_PASSWORD,
).toString("base64");
const gateway = await fetch(origin + "/", {
  headers: { Authorization: "Basic " + auth },
  redirect: "error",
});
assert.equal(gateway.status, 200);
const cookie = gateway.headers.get("set-cookie").split(";")[0];
const user = (role, n) => ({
  name: role + n,
  email: role + n + "@example.test",
  role,
  passwordHash: "invalid synthetic account",
  accountStatus: "ACTIVE",
});
const token = (u) =>
  generateAccessToken({
    sub: u.id,
    email: u.email,
    role: u.role,
    clinicId: u.clinicId,
  });
async function request(path, key, body, idempotencyKey, method = "POST") {
  const headers = { Authorization: "Bearer " + key, Cookie: cookie };
  if (body) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const t = performance.now();
  const response = await fetch(origin + "/api/" + path, {
    headers,
    method: body ? method : "GET",
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  return { status: response.status, data, ms: performance.now() - t };
}
const date = new Date(Date.now() + 3 * 86400000);
date.setUTCHours(4, 30, 0, 0);
const day = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
][date.getUTCDay()];
const stats = (name, rs) => {
  const sorted = rs.map((r) => r.ms).sort((a, b) => a - b);
  const status = {};
  for (const r of rs) status[r.status] = (status[r.status] || 0) + 1;
  const percentile = (p) =>
    Math.round(sorted[Math.ceil(p * sorted.length) - 1]);
  console.log(
    JSON.stringify({
      name,
      n: rs.length,
      status,
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
      max: percentile(1),
    }),
  );
};
try {
  assert.equal(await db.user.count(), 0);
  const clinic = await db.clinic.create({
    data: { name: "Load clinic", slug: "load", address: "Test" },
  });
  const service = await db.service.create({
    data: { name: "Back pain", slug: "load", visitType: "HOME_VISIT" },
  });
  const patients = [];
  for (let i = 0; i < 40; i++) {
    const p = await db.patient.create({
      data: {
        firstName: "Test",
        lastName: String(i),
        user: { create: user("PATIENT", i) },
        addresses: {
          create: {
            label: "Home",
            addressLine1: "Fixture",
            locality: "Nagwa",
            city: "Varanasi",
            state: "Uttar Pradesh",
            postalCode: "221005",
          },
        },
      },
      include: { addresses: true, user: true },
    });
    patients.push({
      id: p.id,
      key: token(p.user),
      patientAddressId: p.addresses[0].id,
    });
  }
  const staff = await db.user.create({
    data: {
      ...user("RECEPTIONIST", 1),
      clinicId: clinic.id,
      callDeskOnly: true,
    },
  });
  const admin = await db.user.create({ data: user("PLATFORM_ADMIN", 1) });
  const therapists = [];
  const search = async (i) =>
    request(
      "home-visits/eligible-providers?" +
        new URLSearchParams({
          serviceId: service.id,
          patientAddressId: patients[i].patientAddressId,
          scheduledStart: date.toISOString(),
          durationMinutes: "45",
          includeTimes: "true",
          limit: "20",
        }),
      patients[i].key,
    );
  for (const population of [10, 50, 100]) {
    for (let i = therapists.length; i < population; i++) {
      const p = await db.physiotherapist.create({
        data: {
          displayName: "Therapist " + i,
          verificationStatus: "VERIFIED",
          clinic: { connect: { id: clinic.id } },
          user: {
            create: { ...user("PHYSIOTHERAPIST", i), clinicId: clinic.id },
          },
          services: { create: { serviceId: service.id } },
          serviceAreas: {
            create: {
              name: "Varanasi: Nagwa",
              city: "Varanasi",
              state: "Uttar Pradesh",
            },
          },
          availabilitySlots: {
            create: { dayOfWeek: day, startTime: "09:00", endTime: "18:00" },
          },
        },
      });
      therapists.push(p);
    }
    const warmup = await search(0);
    assert.equal(warmup.data.total, population);
    const results = [];
    const started = performance.now();
    for (let b = 0; b < 5; b++)
      results.push(
        ...(await Promise.all(patients.slice(0, 20).map((_, i) => search(i)))),
      );
    stats(population + " candidates 20 concurrent search", results);
    console.log(
      "requests/sec",
      Math.round((results.length * 1000) / (performance.now() - started)),
    );
    assert.ok(
      results.every((r) => r.status === 200 && r.data.total === population),
    );
  }
  if (process.argv.includes("--baseline")) process.exitCode = 0;
  else {
    const book = (i, n, t, k) =>
      request(
        "bookings",
        patients[i].key,
        {
          serviceId: service.id,
          patientAddressId: patients[i].patientAddressId,
          physiotherapistId: therapists[n].id,
          date: date.toISOString(),
          startTime: t,
          visitType: "HOME_VISIT",
          durationMinutes: 45,
        },
        k,
      );
    const race = await Promise.all(
      patients.map((_, i) => book(i, 0, "10:00", randomUUID())),
    );
    stats("40 different patients, same slot", race);
    assert.equal(race.filter((r) => r.status === 201).length, 1);
    assert.ok(race.every((r) => [201, 409].includes(r.status)));
    const key = randomUUID();
    const replay = await Promise.all(
      patients.map(() => book(1, 1, "10:00", key)),
    );
    stats("40 retries with one key", replay);
    assert.ok(replay.every((r) => [201, 409].includes(r.status)));
    assert.equal(
      await db.booking.count({
        where: { physiotherapistId: therapists[1].id },
      }),
      1,
    );
    assert.equal(await db.booking.count(), 2);
    const call = await db.introCall.create({
      data: {
        patientId: patients[2].id,
        physiotherapistId: therapists[0].id,
        serviceId: service.id,
        phone: "9000000000",
        preferredAt: date,
      },
    });
    const mixed = [];
    for (let b = 0; b < 25; b++)
      mixed.push(
        ...(await Promise.all(
          patients.map((_, i) =>
            i % 4 === 0
              ? request("admin/work", token(admin))
              : i % 4 === 1
                ? request("reception/calls", token(staff))
                : search(i),
          ),
        )),
      );
    stats("mixed traffic, 40 concurrent", mixed);
    assert.ok(mixed.every((r) => r.status === 200));
    const claims = await Promise.all(
      patients.map((_, i) =>
        request(
          "reception/calls/" + call.id + "/work",
          token(i % 2 === 0 ? staff : admin),
          { action: "CLAIM", version: 0 },
          undefined,
          "PATCH",
        ),
      ),
    );
    stats("40 concurrent callback claims", claims);
    assert.equal(claims.filter((r) => r.status === 200).length, 1);
    assert.ok(claims.every((r) => [200, 409].includes(r.status)));
    assert.equal(
      await db.callbackEvent.count({ where: { callId: call.id } }),
      1,
    );
    const visit = await db.booking.findFirstOrThrow({
      where: { physiotherapistId: therapists[0].id },
    });
    const who = await db.user.findUniqueOrThrow({
      where: { id: therapists[0].userId },
    });
    for (const [action, status] of [
      ["accept", "ACCEPTED"],
      ["on-the-way", "ON_THE_WAY"],
      ["arrived", "ARRIVED"],
      ["start", "IN_SESSION"],
      ["complete", "COMPLETED"],
    ]) {
      const r = await request(
        "home-visits/" + visit.id + "/" + action,
        token(who),
        {},
        undefined,
        "PATCH",
      );
      assert.equal(r.status, 200);
      assert.equal(r.data.homeVisit.status, status);
    }
    assert.equal(
      (await db.booking.findUniqueOrThrow({ where: { id: visit.id } })).status,
      "COMPLETED",
    );
    console.log(
      "Visit progressed through all five therapist actions after competing bookings.",
    );
    const burst = [];
    for (let b = 0; b < 3; b++)
      burst.push(
        ...(await Promise.all(
          Array.from({ length: 100 }, (_, i) => search(i % patients.length)),
        )),
      );
    stats("100 concurrent searches, 100 candidates", burst);
    assert.ok(burst.every((r) => r.status === 200 && r.data.total === 99));
  }
} finally {
  await db.$disconnect();
}
