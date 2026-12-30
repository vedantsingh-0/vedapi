# Vedapi: run both dashboards locally

For hosted, private Broadcast mode, see [REALTIME_SETUP.md](REALTIME_SETUP.md). Local mode uses the existing memory-only tracker.

Use a **fresh clone** or a clean branch. The preview is separate. This app talks to the real Express APIs through the Vite proxy at /api. Use fictional data only until production security and privacy checks are complete.

## 1. Get the code

Choose **one** patch. Use Vedapi-launch-complete.patch for the clean GitHub snapshot at f548560 or Vedapi-launch-update.patch if you already applied the previous Vedapi realtime patch. Do not apply both. If you have another version, verify the patch before applying or start from the clean snapshot. Put the patch in your Downloads folder. From the repository root, check that your working tree is clean, then create a review branch:

    git status --short
    git switch -c review/vedapi-portal
    PATCH="$HOME/Downloads/Vedapi-launch-complete.patch"
    git apply --check "$PATCH" && git apply "$PATCH"

Change PATCH to the update patch if needed. If the check fails, stop rather than forcing it; your checkout may have changed.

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

Visit http://localhost:5173/login. The API health check is http://localhost:4000/api/health. For a fictional patient signup without a real SMS or email provider, follow [Firebase local test](VERIFIED_SIGNUP.md#free-local-test-no-firebase-account-no-sms) and start Vedapi with the emulator variables instead of plain npm run dev. The demo therapist is available for home visits in Nagwa, Bhulanpur, DLW, Chitaipur, Manduadih and Mahmoorganj, Varanasi, Uttar Pradesh. For the local test use Nagwa, PIN 221005, 09:00–18:00 IST, every day. Choose tomorrow 10:00 for a 45-minute home visit. If that slot is taken, try another time.

In another browser profile, sign in as the therapist using the email and password in .vedapi-local/therapist-login.txt. Keep this file private. Accept the request, go through the visit stages, complete the visit and add a fictional session note. Back in the patient dashboard, refresh appointments and check Session notes. Both roles use the same login page. Patients go to /visits, therapists go to /dashboard. For clinic bookings select At a clinic: a 30-minute appointment starts at ₹400, and does not need a patient address. The selected clinic appears before you submit. For home visits, choose or add an address with a landmark and an optional location pin.

### Try the shared portal

1. Sign up as a patient, open Referrals, and copy the personal code. Use it on a second, fictional patient signup. This records the referral, not a discount.
2. Choose Book a call, select a treatment and clinician, and request a future half-hour slot in India. Use a test number only. The request is free, once per patient unless cancelled. The physiotherapist can confirm it in Intro calls. Refresh calls to see that change. This is a callback request, not a dialer or a reserved slot in the home-visit calendar.
3. From Book a visit, select a home address, service and time. The displayed ₹600 for home visits and ₹400 for clinic visits are starting prices, not final quotes or payments. The price is agreed separately after the introductory call.
4. Use separate browser profiles for the two real logins. Demo role switching is only available in the private preview.

### Test an active home visit
1. Use two different browser profiles. Save a test home address with a pin (optional) and choose a future time. In the clinician profile, accept the home visit and select On the way. The patient may need to refresh appointments to see the tracking action.
2. Open Manage tracking and choose Share my location. Use a test position, or get consent from the person using the test device. Keep the clinician page visible. Open Track visit in the patient profile. Only the booked patient can read the latest location. The tracking screen refreshes about every three seconds. Without a pin, distance is not calculated.
3. Test Stop sharing, resuming, and Mark arrived. Check that no point remains visible. Also try switching apps, denying access, and a failed connection. A stale point stops being returned after 45 seconds. Sharing is capped at two hours from On the way. No historical route is stored. A saved address pin remains with the address until removed.
4. The private Site is a separate single-browser simulation. Its route, distance and arrival time are samples. Switching roles shares demo data only within the same session; reloading resets it. The API uses real browser coordinates, a relative position display and straight-line distance, not road directions or a traffic ETA.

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

The web app stores a refresh token in browser storage. Before launch, move to secure HTTP-only cookies with appropriate request protections, implement password recovery, review role and tenant isolation, add rate limiting, and verify privacy, consent, record retention, backup and incident procedures. Verify clinician credentials separately. Run a staging trial with no real medical data. The preview has no live API or payment processor. The two displayed prices are starting figures, not a billing system. Choose rates, travel fees and commissions before taking paid bookings. Use HTTPS for an actual phone pilot. Run the API as a single process until the volatile point store is replaced by a shared short-lived store. Review the location consent and deletion rules, and test on two physical phones before inviting real users. A licensed maps and routing service would be needed for a street map and route-based ETA.

If a previous version issued refresh tokens without a usable ID, those users must sign in again once after upgrading. An earlier login cannot be recovered from an invalid token.
