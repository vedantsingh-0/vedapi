# Vedapi: email verification and private staging

Patient and physiotherapist signup, OTP login and password recovery use email only.
The mobile OTP button is disabled. No phone authentication or SMS provider settings
are needed. Remove obsolete phone settings only from services running this revision.
Keep the historical database migrations intact.

## Account rules

- Select the correct role and request an email code. The code has six digits, expires
  after ten minutes and is single-use. Each code is bound to the email and purpose.
  A new request replaces the previous code. Delivery is limited to one per minute,
  five per address per hour and 120 per hour across the database.
- Signup requires a password and an email code. Email verification does not approve a
  practitioner. A physiotherapist needs professional approval before sign-in. Pending
  applicants can add missing documents with the original password and a separate email
  code. Staff credentials are accepted only on the staff portal.
- **Email OTP** requires an already verified login address. **Password + OTP** also
  checks the original password and can verify a legacy address in the same transaction.
  Neither a password nor an unverified email alone grants a public session.
- Recovery requires a verified login email. Reset revokes old sessions, does not create a
  session and cannot change a role or approval. Never infer ownership from a callback or
  a profile contact. Before rollout, check for mobile-only accounts and arrange an
  identity-checked migration. They cannot use the email-only flows without support. Public refresh also requires a
  verified address. Existing short-lived access tokens are not revoked by deployment.

## API

| Purpose | Request code (POST) | Complete (POST) |
| --- | --- | --- |
| Signup | /api/auth/email-code | /api/auth/register |
| Login | /api/auth/login/email-code | /api/auth/email-login |
| Pending documents | /api/auth/pending-documents/email-code | /api/auth/pending-documents |
| Reset | /api/auth/recovery/email-code | /api/auth/recovery/reset |

Code requests accept only an email. Completion requires email and emailCode plus the
signup fields, expectedRole for login, the new password for reset, or the original
password and documents for a pending application. Password + OTP uses /api/auth/login
with expectedRole and password. No code is included in the API response. Requests do
not disclose whether an account exists. GET /api/auth/signup-options reports only
emailVerification. Legacy records and historical migrations are preserved.

## Local tests and private staging

Use [LOCAL_SETUP.md](LOCAL_SETUP.md) with the isolated local test database. The following
tests mock delivery, require no Resend keys and do not send live messages. Run:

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
three are absent, private staging permits staff login but not public account flows.
Partial configuration fails startup. Production requires email delivery.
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
