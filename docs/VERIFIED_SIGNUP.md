# Vedapi: email verification and private staging

Patient and physiotherapist signup, OTP login and password recovery use email only.
The mobile OTP button is disabled. There is no Firebase authentication or SMS delivery
in this build. Do not connect a live SMS provider to this revision.

## Account rules

- Select the correct role and request an email code. The code has six digits, expires
  after ten minutes and is single-use. Each code is bound to the email and purpose.
  A new request replaces the previous code. Delivery is limited to one per minute,
  five per address per hour and 120 per hour across the database.
- Signup still requires a password. Email verification does not approve a practitioner.
  A physiotherapist needs professional approval before sign-in. Pending applicants can
  submit missing documents separately. Staff use the separate staff login.
- OTP login and reset require an already verified login email. Do not infer ownership
  from a callback, a patient record or an unverified address. A password reset revokes
  existing sessions, does not sign the user in and cannot change the role or approval.
- Existing users can still use their password. For a previously verified mobile-only
  login choose **Use password** then **Use mobile + password**. Without a verified email,
  recovery needs identity-checked support. Do not backfill verification or create duplicates.

## API

| Purpose | Request code (POST) | Complete (POST) |
| --- | --- | --- |
| Signup | /api/auth/email-code | /api/auth/register |
| Login | /api/auth/login/email-code | /api/auth/email-login |
| Reset | /api/auth/recovery/email-code | /api/auth/recovery/reset |

Each request takes only an email. Completion requires email and emailCode, plus the
usual signup fields, expectedRole for login, or the new password for reset. The API
does not expose a code or check whether a user exists when requesting login or reset.
The phone endpoints are removed. GET /api/auth/signup-options reports phoneVerification
as false. Legacy phone records and migrations are preserved; no database rewrite is required.

## Local tests and private staging

Use [LOCAL_SETUP.md](LOCAL_SETUP.md) with the isolated local test database. The following
tests mock delivery, require no Resend keys and do not send live messages:

```sh
npm run test -w apps/api -- tests/security/email-verification.test.ts tests/security/mobile-verification.test.ts
npm run test -w apps/web
```

For a real email test follow [RAILWAY_STAGING.md](RAILWAY_STAGING.md). Only use an
isolated service and consenting test inboxes. Keep access protection and the separate
staging database. In [Resend](https://resend.com/docs/dashboard/domains/introduction)
verify a domain you control via DNS. Configure all three variables **on the server only**:

- RESEND_API_KEY: a sending key for the verified domain.
- VEDAPI_EMAIL_FROM: an address on that domain.
- VEDAPI_EMAIL_OTP_SECRET: a new independent random secret of at least 32 characters.

Do not copy secrets between environments or put them in frontend variables. If all
three are absent, private staging permits password login but not signup, email OTP or
reset. Partial configuration fails startup. Production requires email delivery.
Do not deploy an email-only build to an SMS test service without the email settings.

Before switching a branch, check the deployed revision, staged changes, environment and
database identity. Retain a rollback revision that also honors session revocations.
After switching, check health, the private gate and signup-options. Test a new fictional
account, OTP login, incorrect and expired codes, password reset, old-session rejection,
role isolation and clinician approval. Confirm real delivery in the test inbox.

## Before a public release

Add upstream rate and spending controls. Keep SMS disabled until a separate MSG91
integration is reviewed. Confirm KYC, applicable DLT requirements, consent, pricing,
delivery limits and a verified test on a consenting handset before enabling it.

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
