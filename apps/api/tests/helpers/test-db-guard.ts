/**
 * Stage 0 hard guard: refuses to let tests run against an unsafe database.
 *
 * Rules enforced by assertTestDatabaseUrl():
 *  - URL must parse and use the postgres/postgresql protocol
 *  - Host must be loopback (localhost / 127.0.0.1) — no remote targets
 *  - Database name must be EXACTLY "physioflow_test"
 *
 * resolveTestDatabaseUrl() derives the test URL from whatever DATABASE_URL
 * is provided (CI supplies physioflow_test directly; local dev derives it
 * from the development URL) and then applies the same assertions.
 *
 * Error messages contain host/port/dbname ONLY — never credentials.
 */

export interface TestDbTarget {
  url: string;
  host: string;
  port: string;
  dbName: string;
}

const TEST_DB_NAME = "physioflow_test";
const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function safeDescribe(host: string, port: string, dbName: string): string {
  // Never include username/password.
  return `${host}:${port}/${dbName}`;
}

export function assertTestDatabaseUrl(url: string): TestDbTarget {
  if (!url) {
    throw new Error("TEST_DB_GUARD: no database URL provided");
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("TEST_DB_GUARD: database URL is not a valid URL");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `TEST_DB_GUARD: refusing non-postgres protocol "${parsed.protocol.replace(":", "")}"`,
    );
  }

  const host = parsed.hostname;
  const port = parsed.port || "5432";
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, "").split("?")[0] ?? "");

  if (!host) {
    throw new Error("TEST_DB_GUARD: database URL has no host");
  }

  if (!ALLOWED_HOSTS.has(host)) {
    throw new Error(
      `TEST_DB_GUARD: refusing non-loopback host ${safeDescribe(host, port, dbName)}`,
    );
  }

  if (dbName !== TEST_DB_NAME) {
    throw new Error(
      `TEST_DB_GUARD: refusing unsafe database target ${safeDescribe(host, port, dbName)} — tests may only use "${TEST_DB_NAME}"`,
    );
  }

  return { url, host, port, dbName };
}

export function resolveTestDatabaseUrl(rawUrl: string | undefined): string {
  if (!rawUrl) {
    throw new Error("TEST_DB_GUARD: DATABASE_URL is not set");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("TEST_DB_GUARD: DATABASE_URL is not a valid URL");
  }

  const currentName = decodeURIComponent(parsed.pathname.replace(/^\//, "").split("?")[0] ?? "");

  if (currentName === TEST_DB_NAME) {
    // Already a test URL (e.g. CI): validate as-is.
    assertTestDatabaseUrl(rawUrl);
    return rawUrl;
  }

  // Local development: derive the test URL from the provided one.
  parsed.pathname = `/${TEST_DB_NAME}`;
  const derived = parsed.toString();
  assertTestDatabaseUrl(derived);
  return derived;
}
