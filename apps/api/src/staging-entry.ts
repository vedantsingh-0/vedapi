// A missing Railway setting must never silently connect to a local database.
if (
  !process.env.DATABASE_URL ||
  !process.env.JWT_SECRET ||
  !process.env.JWT_REFRESH_SECRET ||
  process.env.JWT_SECRET.length < 32 ||
  process.env.JWT_REFRESH_SECRET.length < 32 ||
  process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET ||
  Buffer.from(process.env.VEDAPI_DOCUMENT_KEY ?? "", "base64").length !== 32 ||
  !process.env.VEDAPI_STAGING_PASSWORD
) {
  throw new Error("Missing or invalid staging configuration");
}
process.env.NODE_ENV = "production";
process.env.VEDAPI_STAGING = "true";
await import("./index.js");
