import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import app from "../../src/index.js";
import { prisma as appPrisma } from "../../src/db.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";
import { recordPatientAudit, recordDenialAudit } from "../../src/modules/audit/services/audit.js";
import { adminPurposeSchema } from "../../src/modules/audit/schemas/audit.js";

/**
 * Stage 1 / Phase 2B — audit infrastructure tests.
 *
 * Coverage (writer-level vs HTTP-integration-level is stated per describe):
 *  - WRITER LEVEL: audit persistence, transaction rollback (fail-closed
 *    primitive), PII-minimizing projection, denial-audit best-effort,
 *    admin-purpose validation.
 *  - HTTP LEVEL: correlation-id generation/propagation, PLATFORM_ADMIN denial
 *    audit on patient routes, PLATFORM_ADMIN access still denied, no
 *    audit-read API, normal-user regression (no audit rows for non-admins).
 *
 * PLATFORM_ADMIN patient access MUST remain denied throughout Phase 2B —
 * these tests pin that behavior.
 */

const prisma = new PrismaClient();
const RUN = `az${Date.now().toString(36)}`;
const email = (n: string) => `${RUN}.${n}@example.test`;
const DUMMY_HASH =
  "$2a$12$abcdefghijklmnopqrstuu1OqXo8Hk0m0YtG0m0YtG0m0YtG0m0YtG0m0Y"; // 60 chars

const ids = { users: [], patients: [] } as { users: string[]; patients: string[] };
let tokens: { patient: string; platformAdmin: string };
let patient1Id = "";

beforeAll(async () => {
  const pu = await prisma.user.create({
    data: { name: "Audit Patient", email: email("patient"), passwordHash: DUMMY_HASH, role: "PATIENT", accountStatus: "ACTIVE" },
  });
  ids.users.push(pu.id);
  const pa = await prisma.patient.create({
    data: { firstName: "Audit", lastName: "Subject", clinicId: null, userId: pu.id, isActive: true },
  });
  ids.patients.push(pa.id);
  patient1Id = pa.id;

  const au = await prisma.user.create({
    data: { name: "Audit Admin", email: email("admin"), passwordHash: DUMMY_HASH, role: "PLATFORM_ADMIN", accountStatus: "ACTIVE" },
  });
  ids.users.push(au.id);

  tokens = {
    patient: generateAccessToken({ sub: pu.id, email: pu.email, role: "PATIENT", clinicId: null }),
    platformAdmin: generateAccessToken({ sub: au.id, email: au.email, role: "PLATFORM_ADMIN", clinicId: null }),
  };
});

afterAll(async () => {
  // FK-safe teardown (no FKs point at audit logs; delete logs by actor first).
  await prisma.patientAuditLog.deleteMany({ where: { actorUserId: { in: ids.users } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids.patients } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
  await prisma.$disconnect();
});

describe("WRITER LEVEL — audit persistence, rollback, privacy", () => {
  it("persists an audit row with only allow-listed fields", async () => {
    const actorId = ids.users[0];
    await prisma.$transaction(async (tx) => {
      await recordPatientAudit(tx, {
        actorUserId: actorId,
        actorRole: "PLATFORM_ADMIN",
        action: "PATIENT_VIEW",
        resourceType: "Patient",
        resourceId: patient1Id,
        clinicId: null,
        requestId: "req-writer-1",
        reason: "support ticket 12345 investigation",
        resultCount: null,
      });
    });
    const row = await prisma.patientAuditLog.findFirst({ where: { requestId: "req-writer-1" } });
    expect(row).not.toBeNull();
    expect(row!.action).toBe("PATIENT_VIEW");
    expect(row!.outcome).toBe("SUCCESS");
    expect(row!.actorRole).toBe("PLATFORM_ADMIN");
    // Privacy: table columns contain NO patient PII fields at all.
    const keys = Object.keys(row!);
    for (const forbidden of ["patientName", "phone", "email", "address", "medicalHistory", "notes", "body", "password", "token"]) {
      expect(keys.some((k) => k.toLowerCase().includes(forbidden))).toBe(false);
    }
  });

  it("rolls back BOTH the operation and the audit row if the transaction aborts (fail-closed primitive)", async () => {
    const actorId = ids.users[0];
    const marker = `rollback-${Date.now()}`;
    await expect(
      prisma.$transaction(async (tx) => {
        await recordPatientAudit(tx, {
          actorUserId: actorId,
          actorRole: "PLATFORM_ADMIN",
          action: "PATIENT_UPDATE",
          resourceType: "Patient",
          resourceId: patient1Id,
          clinicId: null,
          requestId: marker,
          reason: "rollback scenario must persist nothing",
        });
        // Force the transaction to abort AFTER the audit insert.
        throw new Error("simulated operation failure");
      }),
    ).rejects.toThrow("simulated operation failure");
    const row = await prisma.patientAuditLog.findFirst({ where: { requestId: marker } });
    expect(row).toBeNull(); // audit row rolled back with the operation
  });

  it("rejects an administrative reason longer than 200 characters (fail-closed, no truncation)", async () => {
    const marker = "toolong-" + Date.now();
    await expect(
      prisma.$transaction(async (tx) => {
        await recordPatientAudit(tx, {
          actorUserId: ids.users[0],
          actorRole: "PLATFORM_ADMIN",
          action: "PATIENT_VIEW",
          resourceType: "Patient",
          resourceId: patient1Id,
          clinicId: null,
          requestId: marker,
          reason: "x".repeat(201),
        });
      }),
    ).rejects.toThrow("at most 200 characters");
    const row = await prisma.patientAuditLog.findFirst({ where: { requestId: marker } });
    expect(row).toBeNull(); // rejected outright: nothing persisted, no truncated row
  });

  it("accepts a 200-character administrative reason (boundary, stored verbatim)", async () => {
    const marker = "boundary-" + Date.now();
    const reason200 = "r".repeat(200);
    await prisma.$transaction(async (tx) => {
      await recordPatientAudit(tx, {
        actorUserId: ids.users[0],
        actorRole: "PLATFORM_ADMIN",
        action: "PATIENT_VIEW",
        resourceType: "Patient",
        resourceId: patient1Id,
        clinicId: null,
        requestId: marker,
        reason: reason200,
      });
    });
    const row = await prisma.patientAuditLog.findFirst({ where: { requestId: marker } });
    expect(row).not.toBeNull();
    expect(row!.reason).toHaveLength(200); // stored verbatim, not truncated
  });

  it("denial audit records FAILURE outcome and never throws on persistence success", async () => {
    const actorId = ids.users[0];
    await recordDenialAudit({
      actorUserId: actorId,
      actorRole: "PLATFORM_ADMIN",
      action: "PATIENT_ACCESS_DENIED",
      resourceType: "Patient",
      resourceId: patient1Id,
      clinicId: null,
      requestId: "denial-writer-1",
      reason: null,
    });
    const row = await prisma.patientAuditLog.findFirst({ where: { requestId: "denial-writer-1" } });
    expect(row).not.toBeNull();
    expect(row!.outcome).toBe("FAILURE");
  });

  it("admin purpose schema enforces 10-200 trimmed characters", () => {
    expect(adminPurposeSchema.safeParse("short").success).toBe(false); // <10
    expect(adminPurposeSchema.safeParse("x".repeat(201)).success).toBe(false); // >200
    expect(adminPurposeSchema.safeParse("   valid purpose string   ").success).toBe(true); // trim+bounds
    expect(adminPurposeSchema.parse("   valid purpose string   ")).toBe("valid purpose string");
  });
});

describe("HTTP LEVEL — correlation id", () => {
  it("returns a generated X-Request-Id on health check", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(String(res.headers["x-request-id"])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it("ignores a client-supplied X-Request-Id and returns a fresh one", async () => {
    const supplied = "attacker-controlled-id";
    const res = await request(app).get("/api/health").set("X-Request-Id", supplied);
    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).not.toBe(supplied);
    expect(String(res.headers["x-request-id"])).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("does not change existing auth/401 contract", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.headers["x-request-id"]).toBeTruthy();
  });
});

describe("HTTP LEVEL — PLATFORM_ADMIN denial + access still denied", () => {
  it("denies GET /api/patients/:id (403) and records a PATIENT_ACCESS_DENIED audit row", async () => {
    const before = await prisma.patientAuditLog.count({ where: { actorUserId: ids.users[1], action: "PATIENT_ACCESS_DENIED" } });
    const res = await request(app)
      .get(`/api/patients/${patient1Id}`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe("FORBIDDEN");
    expect(res.body.patient).toBeUndefined(); // no patient data disclosed
    // Denial audit is best-effort fire-and-forget; allow brief settle time.
    await new Promise((r) => setTimeout(r, 300));
    const after = await prisma.patientAuditLog.count({ where: { actorUserId: ids.users[1], action: "PATIENT_ACCESS_DENIED" } });
    expect(after).toBeGreaterThan(before);
  });

  it("denies GET /api/patients (list) with 403 and no patient rows", async () => {
    const res = await request(app)
      .get("/api/patients")
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect(res.status).toBe(403);
    expect(res.body.patients).toBeUndefined();
  });

  it("denies PATCH and POST patient routes for PLATFORM_ADMIN (no bypass added)", async () => {
    const patchRes = await request(app)
      .patch(`/api/patients/${patient1Id}`)
      .set("Authorization", `Bearer ${tokens.platformAdmin}`)
      .send({ firstName: "Hacked" });
    expect(patchRes.status).toBe(403);
    const postRes = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${tokens.platformAdmin}`)
      .send({ firstName: "New", lastName: "Admin" });
    expect(postRes.status).toBe(403);
    // Verify the update did NOT happen.
    const p = await prisma.patient.findUnique({ where: { id: patient1Id } });
    expect(p!.firstName).toBe("Audit");
  });

  it("denial-audit DB write failure still returns 403, discloses nothing, mutates nothing", async () => {
    // Inject a failure into the denial-audit write path by spying on the app's
    // shared Prisma singleton (the exact instance recordDenialAudit writes to).
    const spy = vi
      .spyOn(appPrisma.patientAuditLog, "create")
      .mockRejectedValue(new Error("injected denial-audit write failure"));
    try {
      const res = await request(app)
        .get("/api/patients/" + patient1Id)
        .set("Authorization", "Bearer " + tokens.platformAdmin);
      // Access must remain denied regardless of the audit-write failure.
      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe("FORBIDDEN");
      expect(res.body.patient).toBeUndefined(); // no patient data returned

      // The denial write for THIS request uses its correlation id (req.id),
      // which equals the X-Request-Id response header. Asserting per-request
      // (instead of global counts) keeps this deterministic even if earlier
      // tests' fire-and-forget denial writes are still settling.
      const requestId = String(res.headers["x-request-id"]);
      await new Promise((r) => setTimeout(r, 300)); // let the failed attempt settle
      expect(spy).toHaveBeenCalled(); // the failure was genuinely injected
      const row = await prisma.patientAuditLog.findFirst({ where: { requestId } });
      expect(row).toBeNull(); // the failed write persisted nothing for this request
      // No patient data was mutated by the failed attempt.
      const p = await prisma.patient.findUnique({ where: { id: patient1Id } });
      expect(p!.firstName).toBe("Audit");
    } finally {
      spy.mockRestore(); // always restore mocks after the test
    }
  });
});

describe("HTTP LEVEL — no audit read API", () => {
  it("unmounted audit routes return 404", async () => {
    for (const path of ["/api/audit", "/api/audit-logs", "/api/patient-audit"]) {
      const res = await request(app).get(path).set("Authorization", `Bearer ${tokens.platformAdmin}`);
      expect(res.status).toBe(404);
    }
  });

  it("no path returns audit log data (API absent; generic patient route rejects it)", async () => {
    // /api/patients/audit falls through to GET /:id — rejected by RBAC
    // (403) or param validation (400), never an audit-read response.
    const res = await request(app)
      .get("/api/patients/audit")
      .set("Authorization", `Bearer ${tokens.platformAdmin}`);
    expect([400, 403, 404]).toContain(res.status);
    expect(res.body.logs).toBeUndefined();
    expect(res.body.auditLogs).toBeUndefined();
    expect(res.body.patientAuditLogs).toBeUndefined();
  });
});

describe("HTTP LEVEL — normal-user regression (no audit for non-admins)", () => {
  it("patient can read own record and NO audit row is written", async () => {
    // Per-requestId attribution (deterministic): the self-read own
    // correlation id is taken from the X-Request-Id response header, and we
    // assert NO audit row exists for it. This proves the patient request
    // wrote nothing and is immune to in-flight fire-and-forget denial writes
    // from other tests, so no timing delay is needed.
    const res = await request(app)
      .get(`/api/patients/${patient1Id}`)
      .set("Authorization", `Bearer ${tokens.patient}`);
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe(patient1Id);
    const requestId = String(res.headers["x-request-id"]);
    expect(requestId).toBeTruthy();
    const row = await prisma.patientAuditLog.findFirst({ where: { requestId } });
    expect(row).toBeNull(); // Phase 2B audits only privileged (admin) access
  });

  it("patient list for self still works", async () => {
    const res = await request(app)
      .get("/api/patients")
      .set("Authorization", `Bearer ${tokens.patient}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.patients)).toBe(true);
  });

  it("unauthenticated request still 401 (no audit dependency leaks)", async () => {
    const res = await request(app).get(`/api/patients/${patient1Id}`);
    expect(res.status).toBe(401);
  });
});
