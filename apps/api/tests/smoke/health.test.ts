import { describe, expect, it } from "vitest";
import request from "supertest";
// Importing the app executes src/index.ts (dotenv, helmet, routes, listen on
// PORT=0 set by the vitest env). The health contract is the existing one:
// GET /api/health -> 200 { status: "ok", timestamp: <ISO-8601> }
import app from "../../src/index.js";

describe("GET /api/health (existing contract)", () => {
  it("returns 200 with status ok and an ISO-8601 timestamp", async () => {
    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok" });
    expect(typeof res.body.timestamp).toBe("string");
    // timestamp must parse as a valid date
    expect(Number.isNaN(Date.parse(res.body.timestamp))).toBe(false);
  });

  it("returns JSON content type", async () => {
    const res = await request(app).get("/api/health");
    expect(res.headers["content-type"]).toContain("application/json");
  });
});
