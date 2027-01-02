import { describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../src/index.js";

/**
 * Stage 0 authentication-protection smoke tests.
 * These pin the current contract: every protected route must reject
 * unauthenticated (and garbage-token) requests with 401 before any
 * handler logic runs. They run against the dedicated test database.
 */

const garbageToken = "Bearer not-a-valid.jwt.token";

describe("authentication protection (401 contract)", () => {
  it("GET /api/auth/me without a token -> 401", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBeTruthy();
  });

  it("GET /api/auth/me with a garbage token -> 401", async () => {
    const res = await request(app).get("/api/auth/me").set("Authorization", garbageToken);
    expect(res.status).toBe(401);
  });

  it("GET /api/patients without a token -> 401", async () => {
    const res = await request(app).get("/api/patients");
    expect(res.status).toBe(401);
  });

  it("GET /api/bookings/me without a token -> 401", async () => {
    const res = await request(app).get("/api/bookings/me");
    expect(res.status).toBe(401);
  });

  it("GET /api/home-visits/me without a token -> 401", async () => {
    const res = await request(app).get("/api/home-visits/me");
    expect(res.status).toBe(401);
  });

  it("GET /api/availability without a token -> 401", async () => {
    const res = await request(app).get("/api/availability");
    expect(res.status).toBe(401);
  });

  it("POST /api/auth/staff/email-code with unknown credentials -> 401 (and touches only the test DB)", async () => {
    const res = await request(app)
      .post("/api/auth/staff/email-code")
      .send({ email: "stage0.nonexistent@example.test", password: "WrongPassword123!" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("login with malformed body -> 400 validation error", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "not-an-email" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});
