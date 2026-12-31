# Vedapi: mobile-first signup, OTP sign-in, recovery and private staging

This change is for review, not a live launch. Keep Railway staging private, use fictional
records, and leave the existing service on its current revision until at least one delivery
channel can be tested. Never use the staging database for real patients.

## What changes

- Patients and physiotherapists select **one** contact for signup: Indian mobile (default)
  or email. No email is required for mobile users. The API normalizes equivalent Indian
  formats to +91 and stores no placeholder email. Email-only users can still sign in with
  their email. Do not infer a login phone from callback numbers or patient records.
- **Phone verification defaults to testing.** Firebase Phone Auth verifies the code in the browser.
  Vedapi's API checks the project, signature, phone provider, exact number, expiry and
  original sign-in time. The proof is valid for less than ten minutes, consumed in the same
  database transaction as account creation, OTP sign-in or password reset, and is not a
  Vedapi login token. No raw token or code is stored in the database. The browser signs out of Firebase after verification.
- Email still uses a six-digit code for ten minutes, one use and five attempts. A new code
  invalidates the previous code. The email budget is one send per minute, five per recipient
  per hour and 120 total per hour. Only keyed digests are stored.
- Patients and approved physiotherapists with a verified login contact can choose
  **Sign in with OTP**. Select the role and enter the registered number or choose
  **Use email instead**. Select **Send email code** for email (including Gmail), or
  **Get test code** for a fictional number. Only a separate real-SMS pilot shows
  **Send SMS code**. Enter the six-digit code and select **Verify OTP and sign in**.
  Test mode uses the preset code; the emulator displays it in the terminal. Neither sends SMS.
- `POST /api/auth/login/email-code` sends a sign-in code without checking account existence.
  `POST /api/auth/email-login` accepts only email, emailCode and expectedRole. The phone
  equivalent, `POST /api/auth/phone-login`, receives the number, Firebase ID token and
  expectedRole, not the raw SMS code. Neither method creates or links an account.
  The API checks active status, approval and the verified login contact before issuing the
  usual tab session. **Use password** remains available. Staff use the staff page.
  Applicants still need a password to upload a missing certificate.
- The login and pending-document attempt limiter is process-local (one replica), not
  a distributed security service. It resets on restart. Add upstream request and spending
  controls before public rollout. Do not create duplicate accounts to switch login methods.
- **Forgot password?** on the patient and physiotherapist sign-in page requires a fresh
  proof for the verified login contact. Email codes are bound to exactly one purpose:
  signup, sign-in or recovery. All three share the cooldown and send quota. A reset changes the password and invalidates
  all Vedapi access and refresh tokens. It does not start a session, approve an applicant,
  change a role or link contacts. Pending applicants can still submit missing documents.
  Staff and suspended accounts cannot use public recovery. Existing email accounts without a
  verified contact can still sign in with their password; use an identity-checked support
  process for those users. Do not trust callback numbers or backfill verification flags.

## Free local test (no Firebase account, no SMS)

From a clean checkout, use Node 24 and the local database setup in [LOCAL_SETUP.md](LOCAL_SETUP.md).
For a fresh checkout, run `npm ci` and `bash scripts/vedapi-local.sh setup` once. For an existing
isolated local setup, stop the app and run `bash scripts/vedapi-local.sh update` instead.
Use two terminals in the repo root:

1. Start the official Auth emulator with a demo project. Keep this terminal open.

   ```sh
   npx --yes firebase-tools@16.0.1 emulators:start --only auth --project demo-vedapi --config firebase.json
   ```

2. Start Vedapi in local test mode. Do not put these values into Railway.

   ```sh
   VEDAPI_FIREBASE_MODE=emulator FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npm run dev
   ```

3. Open [patient signup](http://localhost:5173/login?mode=register&role=patient). Enter a
   sample ten-digit mobile number and a new password. Select **Get test code**, then copy
   the code from terminal 1 into the form. No SMS is delivered. Use a different fictional
   number for each test account. The emulator accepts arbitrary sample numbers; do not
   enter real patient information. Only the local emulator uses unsigned tokens.
4. Try an incorrect code, change the number, retry and refresh. Sign out, test OTP sign-in
   with a fresh proof, then try password login. Stop both processes with Ctrl+C and run
   `bash scripts/vedapi-local.sh stop`.
   For a local physiotherapist application, set a **local-only** random document key
   (`VEDAPI_DOCUMENT_KEY`, 32 random bytes in base64) and keep it stable for that database.
   Never use a production key. Do not start the emulator on a public network.

[Firebase Auth emulator](https://firebase.google.com/docs/emulator-suite/connect_auth)
· [Firebase Phone Auth](https://firebase.google.com/docs/auth/web/phone-auth)

## Private Railway staging with fictional numbers only

The **local emulator must never be used on Railway**. A dedicated Firebase test project
issues signed tokens for fictional numbers. The service will not start with a partial
configuration or an emulator host in staging. Keep the current deployment until these
checks pass. No real SMS, no billing upgrade, no production credentials.

1. Open [Firebase project vedapi-63962](https://console.firebase.google.com/project/vedapi-63962/overview).
   Confirm that it is dedicated to testing, on Spark with no billing account linked. Do not
   enable billing. Register a Web app (no hosting required). In Authentication → Sign-in
   method enable Phone. Add up to ten genuinely fictional numbers under **Phone numbers for
   testing**, each with a different random six-digit code. Vedapi only accepts Indian mobile
   format (+91, ten digits starting with 6–9). Do not guess existing phone numbers. If you
   cannot establish that a number is fictional, use the local emulator instead.
2. In Authentication → Settings, authorize the intended private staging hostname,
   `vedapi-staging.up.railway.app`. Keep SMS regions blocked and billing disabled. Restrict
   the browser key to the staging origin and required Firebase APIs. Firebase web config is
   visible to the browser; it is not an Admin secret. Keep test numbers and codes private.
   Test credentials can mint signed tokens: rotate and delete them after testing. Keep the
   test project separate from any future production project. If the console cannot enforce
   a no-real-SMS setup, stop and use only the emulator. Do not enable any SMS destination.
3. Prepare these variables for **vedapi-staging → staging → vedapi** only, using the values from the
   test project's Web app settings. Never copy a service account key, Admin credential,
   or test OTP into these variables. The API accepts hosted test mode only for this project ID.

   | Variable | Value |
   | --- | --- |
   | VEDAPI_FIREBASE_MODE | test |
   | FIREBASE_PROJECT_ID | vedapi-63962 |
   | FIREBASE_WEB_API_KEY | Web config apiKey |
   | FIREBASE_APP_ID | Web config appId |
   | VEDAPI_FIREBASE_TEST_PHONES | Exact fictional +91 numbers as a comma-separated list, no spaces |

   Keep the current staging password, document key, database URL and JWT secrets. Use
   `WEB_URL=https://vedapi-staging.up.railway.app` and one replica. Follow
   [Railway staging](RAILWAY_STAGING.md) for the gateway and root config. Stage changes
   without applying them until the database is ready. Omit `FIREBASE_AUTH_EMULATOR_HOST`
   and old SMS-provider variables. If mobile is not
   configured, it stays unavailable for signup. Do not copy or paste secrets into chat.
4. Optional email: verify a sender domain you own with [Resend](https://resend.com/docs/dashboard/domains/introduction),
   disable tracking for codes, and configure RESEND_API_KEY, VEDAPI_EMAIL_FROM and
   VEDAPI_EMAIL_OTP_SECRET together. Use a unique random secret of at least 32 characters,
   separate from the session keys. Existing users can sign in without either signup provider.
5. Check the database target, backups, restore and migration history. Apply pending
   migrations with the trusted migration role, including `20261230200000_verified_contacts`,
   `20261230210000_firebase_phone_proofs` and `20261231090000_recovery_sessions`.
   Keep the existing service off the new branch until the migration review is complete.
   Confirm the restricted service role can
   insert and read proofs and delete only expired markers. New tables require RLS and no
   anonymous access. Do not run an older client on a database with mobile-only accounts.
6. Deploy only the reviewed `review/otp-both` revision to private staging with
   `/deploy/railway-staging.json`. Do not merge into main. Check that /login and
   /api/auth/signup-options return 401 without gateway access; /api/health is public.
   Verify the gateway, /api/health, /api/auth/signup-options and the browser flow on
   HTTPS. Check that the allowlist rejects another number and that an incorrect code, an
   expired or replayed proof, and a mismatched phone cannot create an account or sign in.
   Check both roles, including denial for a pending clinician. No new migration is required
   for OTP sign-in on a database with the three migrations above. Check that a reset rejects the old password and
   both old tokens, with no bypass of clinician approval. Test legacy email login without OTP.
   A test OTP does not establish actual SMS delivery. Before rollback, check that the prior
   version handles mobile-only users and invalidated sessions; do not revert to an earlier
   build that ignores authVersion or expects every user to have email.

## Separate private real-SMS pilot (not the test environment)

Do not change `vedapi-63962`, enable billing on the test project or add a real number to a
fictional test list. The pilot is optional, requires separate authorization for charges, and
must not reuse a staging database with fictional accounts. Never invite patients to staging.

1. Use a new Firebase project with Phone Authentication, a Web app and **no fictional phone
   numbers**. Verify project ownership, use a separate private service and database, restrict
   authorized domains and key usage to that pilot, and review recaptcha, abuse prevention,
   quotas and billing controls. Review SMS pricing, obtain the owner's billing approval,
   and configure only India (IN) for real SMS. Do not treat the app's preflight as a spending
   limit; requests to Firebase can occur directly from a browser.
2. On the separate password-protected pilot only, provide its project ID, Web API key and
   app ID with `VEDAPI_FIREBASE_MODE=pilot` and `VEDAPI_ALLOW_REAL_SMS=true`. Omit
   `VEDAPI_FIREBASE_TEST_PHONES` and `FIREBASE_AUTH_EMULATOR_HOST`. The app rejects the
   existing test project, mixed test settings and non-staging use. Confirm provider-side
   settings separately: the app cannot detect fictional numbers configured in the console.
3. For email, configure the verified Resend sender and three variables from step 4 above.
   Verify the address is an eligible login contact. Do not set verification flags manually
   or assume that an email or a callback number belongs to a user.
4. With explicit consent, test one number and one mailbox controlled by the operator.
   Confirm the correct dashboard, a wrong-code retry, sign-out and role isolation. Stop
   on unexpected delivery or charges. For rollback, block SMS at the provider and disable
   pilot mode. Keep the test project and production separate.

## Before a public release

- This branch intentionally refuses to start with the test provider outside staging.
  Real phone signup and OTP sign-in require a separate production project, consent and privacy notices,
  a billing decision, a production-only mode, and a tested SMS region policy and abuse
  controls. Confirm local requirements for your business before inviting patients. Verify
  actual delivery to a consenting handset before launch. Billing alerts are not spend caps.
  Check [Firebase limits](https://firebase.google.com/docs/auth/limits) and
  [SMS pricing](https://cloud.google.com/identity-platform/pricing) before enabling billing.

- Verify ownership, first-year and renewal price, DNS control and account recovery for the
  chosen domain before purchase. Set up support mail and verify the separate automated sender.
- Use separate production hosting, database, keys and role accounts. The staging server is
  not a public web deployment. Set up HTTPS, a public frontend and production API routing,
  and private staff/patient routes. Check real service areas, working support contact,
  privacy notices, consent, retention, access logs and restore procedures. Add staff MFA
  and an authenticated verified contact-change process.
- Publish only public information pages. Verify the domain in Google Search Console, submit
  a sitemap limited to public URLs and inspect the live page. Exclude private routes from
  indexing and require authentication independently. A sitemap does not guarantee indexing.
- Before Android distribution, implement the app, review device permissions and data flows,
  publish a privacy policy and an account-deletion request path in the app and on the web.
  Complete Play Console Data safety, health declaration, reviewer access and testing.
  See [Health declaration](https://support.google.com/googleplay/android-developer/answer/14738291),
  [Deletion](https://support.google.com/googleplay/android-developer/answer/13327111) and
  [Testing](https://support.google.com/googleplay/android-developer/answer/14151465).
