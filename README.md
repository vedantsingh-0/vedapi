# Vedapi

Physiotherapy booking and practice management for Varanasi. Patients can request clinic
or home visits, and verified physiotherapists can manage their schedules and visits.

## Start here

- [Local setup](docs/LOCAL_SETUP.md): Node.js 24 (or 22.12+ in the 22.x series), npm, PostgreSQL and isolated fixtures.
- [Email verification](docs/VERIFIED_SIGNUP.md): account rules, Resend configuration and offline tests.
- [Private staging](docs/RAILWAY_STAGING.md): Railway settings, health checks and release checks.
- [Live visit tracking](docs/REALTIME_SETUP.md): Supabase Broadcast setup and restrictions.

## Repository

| Location | Purpose |
| --- | --- |
| `apps/web/src` | React, Vite and TypeScript. Sign-in lives in `auth/`; staff pages are separate. |
| `apps/api/src/modules` | Express routes, validation and business rules. |
| `apps/api/prisma` | PostgreSQL schema and ordered migrations. Do not rewrite deployed migrations. |
| `apps/api/tests`, `apps/web/src/__tests__` | API integration tests and web tests. |
| `deploy/`, `scripts/`, `docs/` | Railway configuration, local tooling and setup guides. |

## Development checks

Run from the repository root. Use a clean checkout and the isolated database in the setup guide.
The web app uses relative `/api` requests. Never put secrets in Vite variables or Git.

```sh
npm ci
npm run db:generate -w apps/api
npm run typecheck
npm run typecheck:tests
npm run lint
npm run test -w apps/web
# Requires the dedicated loopback database physioflow_test.
npm run test -w apps/api
npm run build
```

Patients and physiotherapists need a six-digit email code for signup, sign-in, recovery
and pending document submission. Staff use a separate login. Mobile OTP is unavailable.
The demo does not send messages. Use fictional records only in development and staging.

Private — all rights reserved.
