# Vedapi production checklist

Use the separate Railway production service with `/deploy/railway-production.json` and the reviewed commit on `main`. The browser and API share one origin. Use one replica. Do not copy staging data, passwords, roles or test accounts. Do not deploy this config to staging.

## Private preview first

- Provision a separate Supabase project in Mumbai. Disable its Data API, prohibit public Realtime access and keep the database connection encrypted.
- Run the reviewed Prisma migrations once with a migration account. Provision a restricted runtime role with the necessary table and sequence privileges and explicit RLS policies. Several migrations only grant access to `vedapi_staging`. Do not use that role or a database owner for the running app. Verify that the runtime role can use each feature and cannot change the schema.
- Configure production services and staff separately. Do not seed any demo credentials. Prepare encrypted backups, keep the document key and other recovery material separately, and verify a restore in an isolated database before accepting bookings.
- In Railway set `NODE_ENV=production`, `VEDAPI_SITE_MODE=preview` and `WEB_URL=https://<production-service>.up.railway.app` without a trailing slash. Set `DATABASE_URL` to the production runtime PostgreSQL connection with `sslmode=require`.
- Use fresh independent server secrets for `JWT_SECRET`, `JWT_REFRESH_SECRET`, `VEDAPI_EMAIL_OTP_SECRET` and `VEDAPI_PREVIEW_PASSWORD` (at least 32 random characters each). Generate a new `VEDAPI_DOCUMENT_KEY` from 32 random bytes encoded as base64. Keep keys out of Git, logs and browser bundles.
- Use a separate sending key for `RESEND_API_KEY` and set `VEDAPI_EMAIL_FROM=no-reply@mail.vedapi.co.in`. Do not change the existing mail DNS. For live tracking, configure the production project's private broadcast policies and matching credentials independently. See REALTIME_SETUP.md. Do not use the local tracker for real patients.
- Check `/api/health` (database read), anonymous denial on `/` and login, private preview with username `vedapi`, OTP delivery, session renewal, password reset, staff verification, patient and provider isolation, bookings and commissions. Check public registration, document handling, secure backups and restoration using synthetic records only. Remove test data before launch.

## Go live only after review

1. Record existing DNS for rollback. Add `vedapi.co.in` and `www.vedapi.co.in` to the production service and use the DNS values Railway actually supplies. Check root-domain support with the registrar. Do not change unrelated records, nameservers or mail configuration. Verify ownership, TLS and mail delivery.
2. After launch approval set `WEB_URL=https://vedapi.co.in` and `VEDAPI_SITE_MODE=public` together, and remove `VEDAPI_PREVIEW_PASSWORD`. Verify the apex, the www redirect, private routes, API, and the canonical homepage. If launch checks fail, revert to protected preview and restore previous DNS as needed.
3. Verify the Domain property in Google Search Console via DNS. Submit `https://vedapi.co.in/sitemap.xml` and inspect the homepage. Check `robots.txt`, canonical URL and indexing status. Only the homepage is listed. Staff, patient and authentication pages use noindex, which does not replace server-side authorization. Search placement is not guaranteed.
