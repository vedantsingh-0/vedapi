import { execSync } from "node:child_process";
import { resolveTestDatabaseUrl } from "./helpers/test-db-guard.js";

/**
 * Vitest global setup (Stage 0):
 *  1. Re-validate that the target is the dedicated test database.
 *  2. Bring the test database schema up to date via `prisma migrate deploy`.
 *     (Never `db push`, never `migrate dev`, never a database with data.)
 */
export default function globalSetup(): void {
  const testUrl = resolveTestDatabaseUrl(process.env.DATABASE_URL);
  process.env.DATABASE_URL = testUrl;

  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: testUrl },
  });
}
