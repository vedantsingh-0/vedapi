import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express, { type Express, type RequestHandler } from "express";

const digest = (value: string) => createHash("sha256").update(value).digest();

// A gateway for the test environment only. Its short-lived cookie leaves the
// Authorization header free for Vedapi's own login tokens.
export function stagingAccess(password: string): RequestHandler {
  if (password.length < 32)
    throw new Error("Set a strong VEDAPI_STAGING_PASSWORD");
  const expected = digest("vedapi:" + password);
  const session = randomBytes(32).toString("hex");
  const sessionHash = digest(session);
  const cookie = "__Host-vedapi-stage";
  return (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const value = req.headers.cookie
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    if (value && timingSafeEqual(digest(value), sessionHash)) return next();
    const auth = req.headers.authorization;
    if (
      auth?.startsWith("Basic ") &&
      timingSafeEqual(
        digest(Buffer.from(auth.slice(6), "base64").toString()),
        expected,
      )
    ) {
      res.cookie(cookie, session, {
        secure: true,
        httpOnly: true,
        sameSite: "strict",
        path: "/",
        maxAge: 3600000,
      });
      return next();
    }
    if (!req.path.startsWith("/api/"))
      res.set("WWW-Authenticate", 'Basic realm="Vedapi staging"');
    res.status(401).json({
      error: "Staging access required. Reopen the dashboard to sign in.",
    });
  };
}

export function stagingWeb(app: Express) {
  const root = fileURLToPath(new URL("../../web/dist/", import.meta.url));
  if (!existsSync(root + "index.html"))
    throw new Error("Build the web app before starting staging");
  app.use(express.static(root, { index: false, redirect: false }));
  app.get(
    [
      "/",
      "/login",
      "/patient",
      "/patient/dashboard",
      "/visits",
      "/dashboard",
      "/staff",
      "/admin",
      "/receptionist",
    ],
    (_, res) => {
      res.sendFile(root + "index.html");
    },
  );
}
