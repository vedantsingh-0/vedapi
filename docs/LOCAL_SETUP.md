# Vedapi: run both dashboards locally

For hosted, private Broadcast mode, see [REALTIME_SETUP.md](REALTIME_SETUP.md). Local mode uses the existing memory-only tracker.

Use a **fresh clone** or a clean branch. The preview is separate. This app talks to the real Express APIs through the Vite proxy at /api. Use fictional data only until production security and privacy checks are complete.

## 1. Get the code

Clone the repository and check out the revision you want to test. No patch is needed.

    git clone https://github.com/vedantsingh-0/vedapi.git
    cd vedapi
    git switch review/email-only
    npm ci

## 2. Ubuntu prerequisites

Use Node.js 22.12+ in the 22.x series or Node.js 24+, npm, PostgreSQL server binaries, Git and OpenSSL. This guide assumes a non-root user and a free local port 55432. With Node and npm already installed:

    node -v
    npm -v
    sudo apt update
    sudo apt install postgresql postgresql-client libpq-dev openssl
    npm ci

If pg_config cannot find the PostgreSQL binaries, locate them under /usr/lib/postgresql and set PG_BIN to the correct bin directory in your terminal.

## 3. Create a clean development database

From the repository root:

    bash scripts/vedapi-local.sh setup
    npm run dev

Setup generates a separate cluster in .vedapi-local, creates apps/api/.env, runs Prisma migrations and adds one fictional verified therapist. It will not overwrite existing files. The local database uses loopback port 55432, not your normal PostgreSQL service. If you already have apps/api/.env, work in a separate clean clone for the demo, or keep your existing environment and follow the next section. Never commit or share your .env, .vedapi-local, login details or actual medical records. Both generated paths are ignored by Git.

Visit http://localhost:5173/login. The API health check is http://localhost:4000/api/health. For a local signup test without live delivery, use the [mocked email OTP tests](VERIFIED_SIGNUP.md#local-tests-and-private-staging). The demo therapist is available for home visits in Nagwa, Bhulanpur, DLW, Chitaipur, Manduadih and Mahmoorganj, Varanasi, Uttar Pradesh. For the local test use Nagwa, PIN 221005, 09:00–18:00 IST, every day. Choose tomorrow 10:00 for a 45-minute home visit. If that slot is taken, try another time.

The local therapist uses a fictional address and cannot receive live OTPs. Use the mocked integration tests for this fixture. For a manual two-account trial, use a private staging service with two inboxes you control. Register a test clinician and have an operator approve the application first. Keep the local fixture credentials private. Accept the request, go through the visit stages, complete the visit and add a fictional session note. Back in the patient dashboard, refresh appointments and check Session notes. Both roles use the same login page. Patients go to /visits, therapists go to /dashboard. For clinic bookings select At a clinic: a 30-minute appointment starts at ₹400, and does not need a patient address. The selected clinic appears before you submit. For home visits, choose or add an address with a landmark and an optional location pin.

### Try the shared portal on private staging

1. Sign up as a patient, open Referrals, and copy the personal code. Use it on a second, fictional patient signup. This records the referral, not a discount.
2. Choose Book a call, select a treatment and clinician, and request a future half-hour slot in India. Use a test number only. The request is free, once per patient unless cancelled. The physiotherapist can confirm it in Intro calls. Refresh calls to see that change. This is a callback request, not a dialer or a reserved slot in the home-visit calendar.
3. From Book a visit, select a home address, service and time. The displayed ₹600 for home visits and ₹400 for clinic visits are starting prices, not final quotes or payments. The price is agreed separately after the introductory call.
4. Use separate browser profiles for the two real logins. Demo role switching is only available in the private preview.

### Test an active home visit on private staging
1. Use separate browser profiles and fictional test data. Book a home visit and accept it as the assigned clinician. Leave the appointment open past its scheduled start. Expect Running late for an accepted home visit, not a pending request or a clinic appointment. A receptionist sees only their clinic’s delayed visits.
2. Choose Start session directly. The delay should clear and the patient should see In session. Choose Complete and confirm that the visit moves to history.
3. Repeat with On the way (optional). Both profiles can open Visit updates. Without live tracking, verify the status and time instead of a retry prompt. If configured, test Share my location with consent and a test position. Check that starting the session stops sharing. Only the booked patient may see the latest point. A stale point expires after 45 seconds; sharing is capped at two hours from On the way. A saved address pin remains until removed.
4. With a separate dummy visit, check that Patient not available appears only after the scheduled start for an accepted or travelling visit. Cancel the prompt and check that the visit is unchanged. Confirm no-show and verify the missed visit, cleared delay and stopped location sharing. Do not use this action for a late clinician.
5. The private Site is a separate single-browser simulation. Its route, distance and arrival time are samples. Switching roles shares demo data only within the same session; reloading resets it. The API uses real browser coordinates, a relative position display and straight-line distance, not road directions or a traffic ETA.

## 4. Stop and restart

Stop npm run dev with Ctrl+C. Stop the local database from the repository root:

    bash scripts/vedapi-local.sh stop

If you already set up an earlier Vedapi demo with scripts/vedapi-local.sh, back up your database, stop the running app and run the following from the repo root once after applying the update. It migrates the isolated demo database and adds missing treatments and a sample clinic for the fictional provider. It is not for production or other databases.

    bash scripts/vedapi-local.sh update
    npm run dev

For normal restarts:

    bash scripts/vedapi-local.sh start
    npm run dev

Run setup only once. Keep your .env and cluster together. If setup stopped mid-way, inspect .vedapi-local/init.log or .vedapi-local/postgres.log and check whether port 55432 is occupied. Do not delete an existing database. The setup script deliberately refuses to overwrite any existing configuration.

## 5. Existing development database

Use a backup and a separate development database with no real records. Do not use the local demo seed on a shared or existing database. Check apps/api/.env.example for the settings. Set DATABASE_URL and independent JWT_SECRET and JWT_REFRESH_SECRET values in apps/api/.env, keep PORT=4000 and WEB_URL=http://localhost:5173. Keep real secrets out of the browser and Git. Run:

    npm run db:generate -w apps/api
    npm run db:migrate:deploy -w apps/api
    npm run dev

The provider search needs an active home service, a verified active therapist, a service assignment, coverage for the patient address and matching available hours. For real clinicians, a platform administrator needs to add or approve the catalog and assign only services the clinician actually offers. See apps/api/scripts/home-services.mjs for the suggested treatment names. The web settings in apps/web/.env.example provide display defaults only. They do not configure actual service areas.

## 6. Run checks

Keep the local database running and use another terminal. The API suite uses an isolated, loopback-only database named physioflow_test, never your development records. The test database must be disposable. The local account can create it through Prisma. Do not substitute a production URL.

    npm run typecheck
    npm run typecheck:tests
    npm run test -w apps/web
    npm run test -w apps/api
    npm run build

The compiled API can run with npm run start -w apps/api after stopping the dev server, with the database running. For deployed environments, route /api through a same-origin reverse proxy and serve the SPA with an index.html fallback for its routes. The Vite development proxy is not a production deployment.

## 7. Before real patients

The web app stores a refresh token in browser storage. Before launch, move to secure HTTP-only cookies with appropriate request protections, verify password recovery and session revocation, review role and tenant isolation, add rate limiting, and verify privacy, consent, record retention, backup and incident procedures. Verify clinician credentials separately. Run a staging trial with no real medical data. The preview has no live API or payment processor. The two displayed prices are starting figures, not a billing system. Choose rates, travel fees and commissions before taking paid bookings. Use HTTPS for an actual phone pilot. Run the API as a single process until the volatile point store is replaced by a shared short-lived store. Review the location consent and deletion rules, and test on two physical phones before inviting real users. A licensed maps and routing service would be needed for a street map and route-based ETA.

If a previous version issued refresh tokens without a usable ID, those users must sign in again once after upgrading. An earlier login cannot be recovered from an invalid token.
