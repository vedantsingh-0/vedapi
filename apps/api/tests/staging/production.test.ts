import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import {
  productionConfig,
  productionWeb,
  siteAccess,
} from "../../src/production.js";

const secret = () => randomBytes(32).toString("base64");
const base = {
  NODE_ENV: "production",
  VEDAPI_SITE_MODE: "public",
  WEB_URL: "https://vedapi.co.in",
  DATABASE_URL: "postgresql://example.invalid/db?sslmode=require",
  JWT_SECRET: secret(),
  JWT_REFRESH_SECRET: secret(),
  VEDAPI_EMAIL_OTP_SECRET: secret(),
  VEDAPI_DOCUMENT_KEY: secret(),
  RESEND_API_KEY: "test-only",
  VEDAPI_EMAIL_FROM: "no-reply@mail.vedapi.co.in",
};
const preview = {
  ...base,
  VEDAPI_SITE_MODE: "preview",
  WEB_URL: "https://preview-test.up.railway.app",
  VEDAPI_PREVIEW_PASSWORD: secret(),
};
const root = mkdtempSync(join(tmpdir(), "vedapi-web-")) + sep;
writeFileSync(
  join(root, "index.html"),
  "<html><head><title>Vedapi</title></head><body>Vedapi</body></html>",
);
afterAll(() => rmSync(root, { recursive: true, force: true }));
function application(env: typeof base) {
  const config = productionConfig(env);
  const app = express();
  app.use(siteAccess(config));
  app.get("/api/health", (_, res) => res.sendStatus(200));
  app.get("/api/auth/me", (_, res) => res.sendStatus(401));
  productionWeb(app, config, root);
  return (url: string, host = config.host) =>
    request(app).get(url).set("Host", host);
}
describe("Vedapi production web", () => {
  it("rejects ambiguous, insecure or staging configuration", () => {
    for (const bad of [
      { VEDAPI_SITE_MODE: "" },
      { WEB_URL: preview.WEB_URL },
      { VEDAPI_STAGING: "true" },
      { VEDAPI_TEST_PHYSIO_PASSWORD: "test" },
      { JWT_REFRESH_SECRET: base.JWT_SECRET },
      { DATABASE_URL: "postgresql://example.invalid/db" },
      { VEDAPI_DOCUMENT_KEY: "" },
      { RESEND_API_KEY: "" },
    ])
      expect(() => productionConfig({ ...base, ...bad })).toThrow();
    expect(() =>
      productionConfig({ ...preview, VEDAPI_PREVIEW_PASSWORD: "" }),
    ).toThrow();
  });
  it("protects the preview and separates its cookie from staging", async () => {
    const get = application(preview);
    await get("/api/health").expect(200);
    await get("/")
      .expect(401)
      .expect("X-Robots-Tag", /noindex/);
    await get("/api/auth/me").expect(401);
    const result = await get("/")
      .auth("vedapi", preview.VEDAPI_PREVIEW_PASSWORD)
      .expect(200)
      .expect("X-Robots-Tag", /noindex/);
    expect(result.headers["set-cookie"][0]).toMatch(
      /__Host-vedapi-preview=.*HttpOnly; Secure; SameSite=Strict/,
    );
    await get("/sitemap.xml")
      .auth("vedapi", preview.VEDAPI_PREVIEW_PASSWORD)
      .expect(404);
  });
  it("indexes only the canonical homepage and exposes its sitemap", async () => {
    const get = application(base);
    const res = await get("/").expect(200);
    expect(res.headers["x-robots-tag"]).toBeUndefined();
    expect(res.text).toContain('rel="canonical" href="https://vedapi.co.in/"');
    expect(res.text).toContain('"@type":"WebSite","name":"Vedapi"');
    await get("/robots.txt")
      .expect(200)
      .expect(/https:\/\/vedapi.co.in\/sitemap.xml/);
    const map = await get("/sitemap.xml").expect(200);
    expect(map.text.match(/<loc>[^<]+<\/loc>/g)).toEqual([
      "<loc>https://vedapi.co.in/</loc>",
    ]);
    for (const page of [
      "/login",
      "/admin",
      "/receptionist",
      "/dashboard",
      "/visits",
    ])
      await get(page)
        .expect(200)
        .expect("X-Robots-Tag", /noindex/);
    await get("/api/auth/me")
      .expect(401)
      .expect("X-Robots-Tag", /noindex/);
    await get("/api/missing").expect(404);
    await get("/index.html").expect(404);
  });
  it("redirects www and rejects other hosts", async () => {
    const get = application(base);
    await get("/", "www.vedapi.co.in")
      .expect(308)
      .expect("Location", "https://vedapi.co.in/");
    await get("/", "not-vedapi.example").expect(404);
  });
});
