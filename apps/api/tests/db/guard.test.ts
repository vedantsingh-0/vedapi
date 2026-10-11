import { describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { assertTestDatabaseUrl, resolveTestDatabaseUrl } from "../helpers/test-db-guard.js";

/**
 * Stage 0 safety-gate demonstration:
 *  1. The guard REJECTS unsafe targets (dev/prod/remote/non-postgres).
 *  2. The guard ACCEPTS only physioflow_test on loopback.
 *  3. The live connection is provably on physioflow_test (current_database()).
 * No credentials appear in guard error messages.
 */

const LOOPBACK = "localhost";

function urlFor(dbName: string): string {
  return `postgres://testuser:testpass@${LOOPBACK}:5432/${dbName}`;
}

describe("test-database guard — rejections", () => {
  it("rejects the development database name", () => {
    expect(() => assertTestDatabaseUrl(urlFor("physioflow"))).toThrowError(/TEST_DB_GUARD/);
  });

  it("rejects the postgres maintenance database", () => {
    expect(() => assertTestDatabaseUrl(urlFor("postgres"))).toThrowError(/TEST_DB_GUARD/);
  });

  it("rejects a production-looking database name", () => {
    expect(() => assertTestDatabaseUrl(urlFor("physioflow_prod"))).toThrowError(/TEST_DB_GUARD/);
  });

  it("rejects a non-loopback host", () => {
    expect(() =>
      assertTestDatabaseUrl("postgres://user:pass@db.example.com:5432/physioflow_test"),
    ).toThrowError(/TEST_DB_GUARD/);
  });

  it("rejects non-postgres protocols", () => {
    expect(() => assertTestDatabaseUrl("mysql://localhost:3306/physioflow_test")).toThrowError(
      /TEST_DB_GUARD/,
    );
  });

  it("rejects empty/invalid URLs", () => {
    expect(() => assertTestDatabaseUrl("")).toThrowError(/TEST_DB_GUARD/);
    expect(() => assertTestDatabaseUrl("not a url")).toThrowError(/TEST_DB_GUARD/);
  });

  it("never leaks credentials in its error messages", () => {
    try {
      assertTestDatabaseUrl(urlFor("physioflow"));
      expect.unreachable("should have thrown");
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).not.toContain("testpass");
      expect(msg).not.toContain("testuser");
      expect(msg).not.toContain("@");
    }
  });
});

describe("test-database guard — acceptance and derivation", () => {
  it("accepts physioflow_test on loopback", () => {
    const t = assertTestDatabaseUrl(urlFor("physioflow_test"));
    expect(t.dbName).toBe("physioflow_test");
    expect(t.host).toBe(LOOPBACK);
  });

  it("derives physioflow_test from a development URL", () => {
    const derived = resolveTestDatabaseUrl(urlFor("physioflow"));
    expect(() => assertTestDatabaseUrl(derived)).not.toThrow();
    expect(new URL(derived).pathname).toBe("/physioflow_test");
  });

  it("passes an already-test URL through unchanged", () => {
    const testUrl = urlFor("physioflow_test");
    expect(resolveTestDatabaseUrl(testUrl)).toBe(testUrl);
  });

  it("throws when no URL is provided", () => {
    expect(() => resolveTestDatabaseUrl(undefined)).toThrowError(/TEST_DB_GUARD/);
  });
});

describe("live connection target", () => {
  it("is connected to physioflow_test", async () => {
    const prisma = new PrismaClient();
    try {
      const rows = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
      expect(rows[0]?.db).toBe("physioflow_test");
    } finally {
      await prisma.$disconnect();
    }
  });

  it("rejects any attempt to run against the development database", () => {
    // The strongest form of the guard: whatever DATABASE_URL the test
    // process received, it must pass the assertions or the run aborts.
    const raw = process.env.DATABASE_URL;
    expect(raw).toBeDefined();
    expect(() => assertTestDatabaseUrl(raw as string)).not.toThrow();
    expect(new URL(raw as string).pathname).toBe("/physioflow_test");
  });
});
