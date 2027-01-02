# Vedapi — private home-visit tracking pilot

This is a staging runbook. Do not use real patient names, addresses or GPS until the hosted checks below pass. The public demo is separate and simulated. This change does not deploy a service, change a live database, or alter service areas.

## 1. Choose the project and regions

Use a fresh dedicated Supabase project in South Asia (Mumbai, ap-south-1). Choose Singapore for Railway (Southeast Asia Metal, asia-southeast1-eqsg3a). If Mumbai is unavailable for a new project, use Singapore for both. Do not move a live database or existing service without an approved migration plan. A project can have historical data, so inspect the target before running migrations. Supabase Realtime and Prisma must use the SAME project: the channel rules inspect Vedapi bookings in that database.

The mobile devices connect directly to Supabase for GPS. Railway serves the app API, authenticates each account, signs trip grants, and writes checkpoints. A region setting alone cannot guarantee latency. Measure from Varanasi on a mobile connection.

## 2. Prepare Supabase

- Use a private staging project. Disable public Realtime access in Realtime settings. Do NOT expose Vedapi's public schema via the Supabase Data API. Disable the Data API if unused. If it must remain enabled, revoke client grants or configure separate, fully reviewed RLS for every exposed table. Never let an authenticated browser read patient tables directly.
- Use a server-only TLS PostgreSQL URL. The direct connection is suitable for IPv6-capable hosts. For an IPv4-only persistent backend use the Supabase session pooler, not transaction mode. Use the project's Connect panel. Keep passwords out of logs, Git, the frontend and chat.
- Check that DATABASE_URL points to the intended staging database. For a new project, run the existing Prisma migrations from the repo root using an authorized migration role. For an existing project, first verify migration history and a restorable backup. Do not use db push or the local demo setup on a hosted database.

```sh
npm ci
npm run db:generate -w apps/api
npm run db:migrate:deploy -w apps/api
```

- In the SQL editor for that project run apps/api/supabase/vedapi-realtime.sql as the database owner. The policy helper is in a private schema; it checks the current booking, active identities and role. The SQL requires Supabase's realtime.messages, auth.jwt() and realtime.topic(). Do not apply it to generic PostgreSQL.
- Enable pg_cron, then execute apps/api/supabase/retention.sql. Verify that the scheduled job runs and removes expired test checkpoints. The default is a 24-hour retention target with cleanup every 15 minutes. Supabase backups have independent retention. Verify the approved retention and patient/clinician notices before the pilot.
- Leave Broadcast disabled until the SQL protections and cleanup are verified. The tracking history is not exposed through a browser API. No Postgres Changes publication or Realtime message persistence is required.

## 3. Configure the Railway API

Use a dedicated private staging deployment. Keep the repository root as the Railway service root and set the API service config file path to /deploy/railway-api.json. It selects a single Singapore replica and the health check. The file is opt-in to prevent affecting another repository service. No migration is run automatically. Do not put a real key in .env.example, any VITE_ variable or the client bundle. Keep the existing Vedapi login keys separate. For the project-specific signing key, follow the Supabase signing-key import procedure. Generate a private ES256 JWK on a trusted machine with the official Supabase CLI (supabase gen signing-key --algorithm ES256), save it securely, and import it as a standby signing key in the new project's Auth settings. Follow the documented activation procedure and verify the key ID. Key rotation can affect existing sessions; do not rotate a live project for this pilot. Never send private keys through chat or commit them.

Set these variables in Railway's service settings, not in the browser:

| Variable | Value |
| --- | --- |
| NODE_ENV | production |
| DATABASE_URL | TLS URL for the same Supabase PostgreSQL project |
| WEB_URL | exact HTTPS frontend origin |
| JWT_SECRET, JWT_REFRESH_SECRET | two distinct high-entropy Vedapi secrets |
| SUPABASE_URL | https://your-project-ref.supabase.co |
| SUPABASE_PUBLISHABLE_KEY | project publishable key, starting with sb_publishable_ |
| SUPABASE_SIGNING_JWK | full single-line private ES256 JWK including kid, sealed server variable |
| VEDAPI_TRACKING_MODE | broadcast, after setup is verified |

Do not use a service_role key or an sb_secret_ key in the browser. The API returns only a publishable key and a short-lived, trip-scoped token to a permitted user. Avoid logging HTTP bodies, Authorization headers, GPS fixes or websocket payloads. Leave the existing user login and refresh configuration in place. The web client calls same-origin /api; configure a reverse proxy and SPA history fallback, not a Vite development server. Railway must use a root workspace build (npm ci, npm run db:generate -w apps/api, npm run build:api) and npm run start -w apps/api. Deploy the web build separately with npm run build:web. Verify /api/health, frontend access, and HTTPS on both phones.

## 4. Verify the private pilot

1. Use two separate test accounts and phones with an approved home booking. Accept and mark it On the way. The therapist must tap Share my location and keep the screen visible. The patient opens Track visit. A saved destination pin is optional; without it no distance is calculated.
2. Confirm a private WebSocket for the trip, roughly one fresh fix per four seconds in motion, and no repeated GPS POSTs to /api/tracking/:id. A status/authorization refresh every 25 seconds is expected. The first checkpoint and subsequent checkpoints at least 20 seconds apart use /api/tracking/:id/checkpoint. The DB also serializes concurrent writers. There is no replay of stored coordinates when a patient joins.
3. Try another patient's and another therapist's accounts, including a trip token on the wrong topic. Verify access is denied and that clients cannot access patient tables. The viewer cannot publish. The sender cannot receive other users' locations.
4. Test stop, backgrounding, network interruption, recovery, cancellation and arrival. A stop message clears the marker. If it is lost the viewer hides a stale fix after 45 seconds. Realtime caches channel permissions; tokens last at most 60 seconds, renewed only while authorized. A trip is limited to two hours. A blocked or offline client may need to reopen tracking.
5. Check the DB with aggregate counts only. Confirm that the test rows disappear after retention, including after an API restart. Review failures and mobile network latency before allowing real patients. A moving marker is not a road map or an ETA.

For local development only, leave VEDAPI_TRACKING_MODE unset or set it to local. This retains the single-process, expiring in-memory implementation, with no checkpoint writes. In production, a missing mode fails closed for live tracking. Do not switch production to local mode to work around failed private-channel authorization.

References: https://supabase.com/docs/guides/platform/regions ; https://docs.railway.com/deployments/regions ; https://supabase.com/docs/guides/realtime/authorization ; https://supabase.com/docs/guides/auth/signing-keys ; https://supabase.com/docs/guides/database/connecting-to-postgres
