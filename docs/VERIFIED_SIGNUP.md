# Vedapi: mobile-first signup and launch checklist

This change is for review, not a live launch. Keep Railway staging private, use fictional
records, and leave the existing service on its current revision until at least one delivery
channel can be tested. Never use the staging database for real patients.

## What changes

- Patients and physiotherapists select **one** contact for signup: Indian mobile (default)
  or email. No email is required for mobile users. The API normalizes equivalent Indian
  formats to +91 and stores no placeholder email. Email-only users can still sign in with
  their email. Do not infer a login phone from callback numbers or patient records.
- A six-digit signup code is valid for ten minutes after issuance, one use, five attempts.
  A replacement invalidates the old code. Limits: one send per minute, five sends per
  recipient per hour, and 120 total per hour across both channels. The shared DB table
  stores keyed digests rather than readable codes. Used or failed codes remain inactive
  for the quota window and are pruned on future sends. No codes are returned in API responses.
- A password is required for later sign-in. The portal still checks user role, account
  status and clinician approval. Admins and receptionists continue using the staff page.
  Phone-based applicants can upload a missing certificate using the same credentials.
- The login and pending-document attempt limiter is process-local (one replica), not
  a distributed security service. It resets on restart. Add upstream request and spending
  controls before public rollout. No automatic email-to-mobile account linking or password
  reset is included. Do not create duplicate accounts to switch login methods.

## Providers and Railway setup

Configure variables only in the API service's private environment. Never put credentials
in a VITE variable, a Git commit, a screenshot, or a chat. Use different random secrets
of at least 32 characters for each channel and for the session keys. Configure a complete
channel together. A partially configured channel fails startup. Without a configured
channel, signup with that method is unavailable, not silently unverified.
Outside staging, production startup requires both channels.

1. SMS: complete the Indian sender and template registration with your provider. Map the
   approved content to a MSG91 SMS flow with the single variable named OTP. Example
   wording to submit, not an approved template: “Your Vedapi signup code is {#var#}.
   It expires in 10 minutes. Do not share it.” Use the exact approved text and sender.
   Configure MSG91_AUTH_KEY, MSG91_TEMPLATE_ID (MSG91 flow/template ID, not the DLT ID),
   MSG91_SENDER_ID, and VEDAPI_SMS_OTP_SECRET. Set a provider spending limit and alert.
   [MSG91 DLT setup](https://msg91.com/en/help/dlt-registration-in-india/step-by-step-guide-to-implement-dlt-in-sms)
   · [SMS API](https://docs.msg91.com/sms/send-sms).
2. Email: use a domain you own. Keep the human support mailbox separate from automated
   messages. Use a dedicated sender subdomain such as auth.example.org. Add the DNS
   records Resend provides, verify the domain, disable open and click tracking for codes,
   and issue a sending-only key. Configure RESEND_API_KEY, VEDAPI_EMAIL_FROM and
   VEDAPI_EMAIL_OTP_SECRET. [Resend domains](https://resend.com/docs/dashboard/domains/introduction).
3. Back up the staging DB and verify restore on an isolated instance. Confirm the target
   and applied Prisma migrations. Apply only the new 20261230200000_verified_contacts
   migration via the trusted migration role, not the running application. The SQL allows
   null email only for verified mobile patient/physiotherapist accounts. Check existing
   logins and the schema before deploying. Do not deploy the old client on a database
   containing mobile-only accounts. Preserve existing users and migration history.
4. Verify the private gateway, /api/health and /api/auth/signup-options. With consent,
   test both channels using team-owned destinations only. Confirm delivery and expiration,
   change contact after sending a code, retry a consumed code, and verify sign-in after a
   fresh session. Confirm the staff and clinician restrictions and test a complete visit.
   A successful provider API response alone does not prove delivery to a handset or inbox.

## Before a public release

- Verify ownership, first-year and renewal price, DNS control and account recovery for the
  chosen domain before purchase. Set up support mail and verify the separate automated sender.
- Use separate production hosting, database, keys and role accounts. The staging server is
  not a public web deployment. Set up HTTPS, a public frontend and production API routing,
  and private staff/patient routes. Check real service areas, working support contact,
  privacy notices, consent, retention, access logs and restore procedures. Add secure
  account recovery, staff MFA, and an authenticated verified contact-change process.
- Publish only public information pages. Verify the domain in Google Search Console, submit
  a sitemap limited to public URLs and inspect the live page. Exclude private routes from
  indexing and require authentication independently. A sitemap does not guarantee indexing.
- Before Android distribution, implement the app, review device permissions and data flows,
  publish a privacy policy and an account-deletion request path in the app and on the web.
  Complete Play Console Data safety, health declaration, reviewer access and testing.
  See [Health declaration](https://support.google.com/googleplay/android-developer/answer/14738291),
  [Deletion](https://support.google.com/googleplay/android-developer/answer/13327111) and
  [Testing](https://support.google.com/googleplay/android-developer/answer/14151465).
