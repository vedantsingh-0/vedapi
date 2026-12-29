import { randomBytes } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { stagingAccess } from "../../src/staging.js";

const password = randomBytes(32).toString("hex");
const app = express();
app.use(stagingAccess(password));
app.get("/api/auth/me", (req, res) => {
  res.json({ bearer: req.headers.authorization === "Bearer test-only" });
});
app.get("/login", (_, res) => res.send("Login"));

describe("Staging access", () => {
  it("fails closed for weak or missing settings", () => {
    expect(() => stagingAccess("")).toThrow();
    expect(() => stagingAccess("too-short")).toThrow();
  });
  it("blocks anonymous users and rejects an incorrect password", async () => {
    await request(app).get("/api/auth/me").expect(401);
    await request(app).get("/login").auth("vedapi", "incorrect").expect(401);
    await request(app)
      .get("/login")
      .expect("WWW-Authenticate", /Basic/)
      .expect(401);
  });
  it("uses a secure cookie without consuming the application's bearer token", async () => {
    const result = await request(app)
      .get("/login")
      .auth("vedapi", password)
      .expect(200);
    const raw = result.headers["set-cookie"][0];
    expect(raw).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer test-only")
      .set("Cookie", raw.split(";")[0])
      .expect(200, { bearer: true });
    await request(app)
      .get("/api/auth/me")
      .set("Cookie", "__Host-vedapi-stage=invalid")
      .expect(401);
  });
});
