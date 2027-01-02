import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import "dotenv/config";
import { resolveTestDatabaseUrl } from "./tests/helpers/test-db-guard.js";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

// Resolve + validate the test database URL BEFORE any test can run.
// Throws (failing the whole vitest run) if the target is not physioflow_test.
const testDatabaseUrl = resolveTestDatabaseUrl(process.env.DATABASE_URL);

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    // Sequential execution: one worker => test files run one at a time,
    // keeping DB assertions deterministic on a shared test database.
    maxWorkers: 1,
    env: {
      DATABASE_URL: testDatabaseUrl,
      // index.ts binds PORT on import; port 0 = ephemeral, never collides
      // with a locally running dev server.
      PORT: "0",
      NODE_ENV: "test",
      VEDAPI_DOCUMENT_KEY: randomBytes(32).toString("base64"),
      JWT_SECRET: process.env.JWT_SECRET ?? "stage0-test-access-secret",
      JWT_REFRESH_SECRET:
        process.env.JWT_REFRESH_SECRET ?? "stage0-test-refresh-secret",
    },
    testTimeout: 30000,
    hookTimeout: 120000,
  },
});
