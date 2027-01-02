import express, { type Express, type RequestHandler } from "express";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { privateAccess, webRoutes } from "./staging.js";

const site = "https://vedapi.co.in";
export function productionConfig(env: NodeJS.ProcessEnv) {
  const mode = env.VEDAPI_SITE_MODE;
  const preview = mode === "preview";
  const origin = env.WEB_URL ?? "";
  const secrets = [
    env.JWT_SECRET,
    env.JWT_REFRESH_SECRET,
    env.VEDAPI_EMAIL_OTP_SECRET,
    env.VEDAPI_DOCUMENT_KEY,
    ...(preview ? [env.VEDAPI_PREVIEW_PASSWORD] : []),
  ];
  if (
    env.NODE_ENV !== "production" ||
    env.VEDAPI_STAGING ||
    Object.keys(env).some(
      (k) => k.startsWith("VEDAPI_TEST_") || k.startsWith("VEDAPI_STAGING_"),
    ) ||
    (!preview && mode !== "public") ||
    (preview
      ? !/^https:\/\/[a-z0-9-]+\.up\.railway\.app$/.test(origin)
      : origin !== site) ||
    !env.DATABASE_URL?.startsWith("postgresql://") ||
    new URL(env.DATABASE_URL).searchParams.get("sslmode") !== "require" ||
    !env.RESEND_API_KEY?.trim() ||
    env.VEDAPI_EMAIL_FROM !== "no-reply@mail.vedapi.co.in" ||
    secrets.some((s) => !s || s.trim().length < 32) ||
    new Set(secrets).size !== secrets.length ||
    Buffer.from(env.VEDAPI_DOCUMENT_KEY ?? "", "base64").length !== 32
  )
    throw new Error("Missing or invalid Vedapi production configuration");
  return {
    preview,
    host: new URL(origin).host,
    password: env.VEDAPI_PREVIEW_PASSWORD ?? "",
  };
}
type Config = ReturnType<typeof productionConfig>;

// Mount before application routes. The only public endpoint in preview is health.
export function siteAccess(config: Config): RequestHandler {
  const gate = config.preview
    ? privateAccess(config.password, "preview")
    : null;
  return (req, res, next) => {
    res.set("X-Robots-Tag", "noindex, nofollow");
    if (req.path === "/api/health") return next();
    const host = req.get("host")?.toLowerCase();
    if (host !== config.host) {
      if (
        !config.preview &&
        host === "www.vedapi.co.in" &&
        ["GET", "HEAD"].includes(req.method) &&
        !req.path.startsWith("/api/")
      )
        return res.redirect(308, site + req.originalUrl);
      return res.sendStatus(404);
    }
    if (gate) return gate(req, res, next);
    if (req.path.startsWith("/assets/") || req.path.startsWith("/vedapi/"))
      res.removeHeader("X-Robots-Tag");
    next();
  };
}

const homeMetadata = `
    <link rel="canonical" href="${site}/" />
    <meta property="og:site_name" content="Vedapi" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${site}/" />
    <meta property="og:title" content="Vedapi | Home physiotherapy in Varanasi" />
    <meta property="og:image" content="${site}/vedapi/home.webp" />
    <script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Vedapi",
      url: site + "/",
    })}</script>`;

export function productionWeb(
  app: Express,
  config: Config,
  root = fileURLToPath(new URL("../../web/dist/", import.meta.url)),
) {
  const page = readFileSync(root + "index.html", "utf8");
  if (!page.includes("</head>")) throw new Error("Invalid web build");
  const home = page.replace("</head>", homeMetadata + "\n  </head>");
  if (!config.preview) {
    app.get("/robots.txt", (_, res) => {
      res.removeHeader("X-Robots-Tag");
      res
        .type("text/plain")
        .send("User-agent: *\nAllow: /\nSitemap: " + site + "/sitemap.xml\n");
    });
    app.get("/sitemap.xml", (_, res) => {
      res.removeHeader("X-Robots-Tag");
      res
        .type("application/xml")
        .send(
          `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${site}/</loc></url></urlset>\n`,
        );
    });
  }
  app.get("/", (_, res) => {
    if (!config.preview) res.removeHeader("X-Robots-Tag");
    res.type("html").send(home);
  });
  app.get(webRoutes, (_, res) => {
    res.set("Cache-Control", "private, no-store").type("html").send(page);
  });
  for (const path of ["assets", "vedapi"]) {
    app.use(
      "/" + path,
      express.static(root + path, { index: false, redirect: false }),
    );
  }
}
