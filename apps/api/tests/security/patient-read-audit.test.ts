import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { PrismaClient, type Role } from "@prisma/client";
import app from "../../src/index.js";
import { prisma as appPrisma } from "../../src/db.js";
import { generateAccessToken } from "../../src/modules/auth/utils/tokens.js";

/**
 * Phase 2C Stage B1 - fail-closed auditing of successful privileged patient
 * reads (GET /api/patients/:id).
 *
 * Policy:
 *  - A read by anyone OTHER than the patient themself is privileged access to
 *    another person's PHI and MUST be durably audited (PATIENT_VIEW, SUCCESS)
 *    BEFORE the data is returned.
 *  - A patient reading their OWN record is not audited (Phase 2B policy).
 *  - If the audit write fails, NO patient PII is returned (503 AUDIT_UNAVAILABLE).
 *  - PLATFORM_ADMIN and cross-tenant access remain denied; a denied request
 *    never creates a SUCCESS audit row.
 *
 * All audit assertions are attributed by per-request correlation id (the
 * X-Request-Id response header) to avoid global-count races with concurrent
 * fire-and-forget denial writes.
 */

const prisma = new PrismaClient();
const RUN = `b1${Date.now().toString(36)}`;
const email = (n: string) => `${RUN}.${n}@example.test`;
const slug = (n: string) => `${RUN}-${n}`;

// Dummy bcrypt-shaped hash - never verified, never printed.
const DUMMY_HASH =
  "$2a$12$abcdefghijklmnopqrstuu1OqXo8Hk0m0YtG0m0YtG0m0YtG0m0YtG0m0Y"; // 60 chars

const ids = {
  users: [] as string[],
  clinics: [] as string[],
  patients: [] as string[],
  services: [] as string[],
  bookings: [] as string[],
};

let clinicA = "";
let clinicB = "";
let patient1Id = "";
let patient2Id = "";

interface Tokens {
  patient1: string;
  patient2: string;
  clinicAdminA: string;
  receptionistA: string;
  clinicPhysioA: string;
  clinicAdminB: string;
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

  const mkUser = async (n: string, role: Role, clinicId: string | null) => {
    const u = await prisma.user.create({
      data: { name: `User ${n}`, email: email(n), passwordHash: DUMMY_HASH, role, accountStatus: "ACTIVE", clinicId },
    });
    ids.users.push(u.id);
    return u;
  };

  const p1u = await mkUser("patient1", "PATIENT", null);
  const p2u = await mkUser("patient2", "PATIENT", null);
  const clinicAdminAU = await mkUser("clinicadminA", "CLINIC_ADMIN", clinicA);
  const receptionistAU = await mkUser("receptionistA", "RECEPTIONIST", clinicA);
  const clinicPhysioAU = await mkUser("clinicphysioA", "PHYSIOTHERAPIST", clinicA);
  const clinicAdminBU = await mkUser("clinicadminB", "CLINIC_ADMIN", clinicB);
  const platformAdminU = await mkUser("platformadmin", "PLATFORM_ADMIN", null);

  const clinician = await prisma.physiotherapist.create({
    data: { userId: clinicPhysioAU.id, clinicId: clinicA, displayName: "Clinic Physio A", verificationStatus: "VERIFIED", isActive: true },
  });

  // Patients belong to distinct clinics for cross-tenant checks.
  const p1 = await prisma.patient.create({
    data: { firstName: "PiiOne", lastName: "Subject", clinicId: clinicA, userId: p1u.id, isActive: true },
  });
  const p2 = await prisma.patient.create({
    data: { firstName: "PiiTwo", lastName: "Subject", clinicId: clinicB, userId: p2u.id, isActive: true },
  });
  patient1Id = p1.id;
  patient2Id = p2.id;
  ids.patients.push(p1.id, p2.id);

  const service = await prisma.service.create({
    data: { name: "Audit visit", slug: slug("svc"), visitType: "CLINIC_VISIT", isActive: true },
  });
  ids.services.push(service.id);
  const start = new Date(Date.now() + 7 * 86400000);
  const booking = await prisma.booking.create({
    data: {
      patientId: p1.id, physiotherapistId: clinician.id, serviceId: service.id, clinicId: clinicA,
      visitType: "CLINIC_VISIT", scheduledStart: start, scheduledEnd: new Date(start.getTime() + 3600000),
      durationMinutes: 60, status: "CONFIRMED",
    },
  });
  ids.bookings.push(booking.id);

  tokens = {
    patient1: tok(p1u.id, "PATIENT", null, p1u.email),
    patient2: tok(p2u.id, "PATIENT", null, p2u.email),
    clinicAdminA: tok(clinicAdminAU.id, "CLINIC_ADMIN", clinicA, clinicAdminAU.email),
    receptionistA: tok(receptionistAU.id, "RECEPTIONIST", clinicA, receptionistAU.email),
    clinicPhysioA: tok(clinicPhysioAU.id, "PHYSIOTHERAPIST", clinicA, clinicPhysioAU.email),
    clinicAdminB: tok(clinicAdminBU.id, "CLINIC_ADMIN", clinicB, clinicAdminBU.email),
    platformAdmin: tok(platformAdminU.id, "PLATFORM_ADMIN", null, platformAdminU.email),
  };
});

afterAll(async () => {
  // FK-safe teardown; delete audit rows by actor first (no FK to users).
  await prisma.patientAuditLog.deleteMany({ where: { actorUserId: { in: ids.users } } });
  await prisma.booking.deleteMany({ where: { id: { in: ids.bookings } } });
  await prisma.service.deleteMany({ where: { id: { in: ids.services } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids.patients } } });
  await prisma.physiotherapist.deleteMany({ where: { userId: { in: ids.users } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
  await prisma.clinic.deleteMany({ where: { id: { in: ids.clinics } } });
  await prisma.$disconnect();
});

// Helper: perform a GET /:id and return status + per-request correlation id.
async function readPatient(id: string, bearer: string) {
  const res = await request(app)
    .get(`/api/patients/${id}`)
    .set("Authorization", `Bearer ${bearer}`);
  const requestId = String(res.headers["x-request-id"]);
  return { res, requestId };
}

describe("Successful privileged patient reads are audited (PATIENT_VIEW/SUCCESS)", () => {
  it("clinic staff read succeeds and writes exactly one SUCCESS audit row (200)", async () => {
    const { res, requestId } = await readPatient(patient1Id, tokens.clinicAdminA);
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe(patient1Id);
    expect(requestId).toBeTruthy();

    const rows = await prisma.patientAuditLog.findMany({ where: { requestId } });
    expect(rows.length).toBe(1);
    expect(rows[0].action).toBe("PATIENT_VIEW");
    expect(rows[0].outcome).toBe("SUCCESS");
    expect(rows[0].resourceType).toBe("Patient");
    expect(rows[0].resourceId).toBe(patient1Id);
    expect(rows[0].actorRole).toBe("CLINIC_ADMIN");
    expect(rows[0].clinicId).toBe(clinicA);
  });

  it("receptionist read is also audited (200)", async () => {
    const { res, requestId } = await readPatient(patient1Id, tokens.receptionistA);
    expect(res.status).toBe(200);
    const rows = await prisma.patientAuditLog.findMany({ where: { requestId } });
    expect(rows.length).toBe(1);
    expect(rows[0].actorRole).toBe("RECEPTIONIST");
  });

  it("clinic-affiliated physiotherapist read is audited (200)", async () => {
    const { res, requestId } = await readPatient(patient1Id, tokens.clinicPhysioA);
    expect(res.status).toBe(200);
    const rows = await prisma.patientAuditLog.findMany({ where: { requestId } });
    expect(rows.length).toBe(1);
    expect(rows[0].actorRole).toBe("PHYSIOTHERAPIST");
  });
});

describe("Patient self-read policy (not audited)", () => {
  it("patient reading their OWN record succeeds and writes NO audit row (200)", async () => {
    const { res, requestId } = await readPatient(patient1Id, tokens.patient1);
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe(patient1Id);
    const rows = await prisma.patientAuditLog.findMany({ where: { requestId } });
    expect(rows.length).toBe(0);
  });
});

describe("Audit rows contain no patient PII", () => {
  it("a SUCCESS audit row exposes only allow-listed, non-PII fields", async () => {
    const { requestId } = await readPatient(patient1Id, tokens.clinicAdminA);
    const row = await prisma.patientAuditLog.findFirst({ where: { requestId } });
    expect(row).not.toBeNull();
    const keys = Object.keys(row as object);
    const allowed = new Set([
      "id",
      "actorUserId",
      "actorRole",
      "action",
      "outcome",
      "resourceType",
      "resourceId",
      "clinicId",
      "requestId",
      "reason",
      "resultCount",
      "createdAt",
    ]);
    for (const k of keys) expect(allowed.has(k)).toBe(true);
    // No patient-identifying values anywhere in the row.
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("PiiOne");
    expect(serialized).not.toContain("Subject");
    expect(row!.reason).toBeNull();
  });
});

describe("Fail-closed: audit-write failure prevents PII disclosure", () => {
  it("injected audit failure returns 503 AUDIT_UNAVAILABLE and NO patient data", async () => {
    const spy = vi
      .spyOn(appPrisma.patientAuditLog, "create")
      .mockRejectedValue(new Error("injected audit write failure"));
    try {
      const { res } = await readPatient(patient1Id, tokens.clinicAdminA);
      expect(res.status).toBe(503);
      expect(res.body.error?.code).toBe("AUDIT_UNAVAILABLE");
      // No patient PII in the response body.
      expect(res.body.patient).toBeUndefined();
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain("PiiOne");
      expect(serialized).not.toContain("Subject");
      expect(spy).toHaveBeenCalled(); // failure genuinely injected
    } finally {
      spy.mockRestore();
    }
  });

  it("a failed audit does not allow a successful response to escape (patient self-read unaffected)", async () => {
    // Sanity: with the spy restored, the same privileged read succeeds again
    // and is properly audited - proving the 503 above was the fail-closed path.
    const { res, requestId } = await readPatient(patient1Id, tokens.clinicAdminA);
    expect(res.status).toBe(200);
    const rows = await prisma.patientAuditLog.findMany({ where: { requestId } });
    expect(rows.length).toBe(1);
  });
});

describe("Denied access is unchanged and creates no SUCCESS audit row", () => {
  it("cross-tenant clinic admin read is denied (403) with no SUCCESS audit row", async () => {
    const { res, requestId } = await readPatient(patient1Id, tokens.clinicAdminB);
    expect(res.status).toBe(403);
    expect(res.body.patient).toBeUndefined();
    const successRows = await prisma.patientAuditLog.findMany({
      where: { requestId, outcome: "SUCCESS" },
    });
    expect(successRows.length).toBe(0);
  });

  it("a patient cannot read another patient's record (403) with no SUCCESS audit row", async () => {
    const { res, requestId } = await readPatient(patient1Id, tokens.patient2);
    expect(res.status).toBe(403);
    const successRows = await prisma.patientAuditLog.findMany({
      where: { requestId, outcome: "SUCCESS" },
    });
    expect(successRows.length).toBe(0);
  });

  it("PLATFORM_ADMIN read remains denied (403) with no SUCCESS audit row", async () => {
    const { res, requestId } = await readPatient(patient1Id, tokens.platformAdmin);
    expect(res.status).toBe(403);
    expect(res.body.patient).toBeUndefined();
    const successRows = await prisma.patientAuditLog.findMany({
      where: { requestId, outcome: "SUCCESS" },
    });
    expect(successRows.length).toBe(0);
  });
});
