# Session security rollout

Deploy the API and web build together behind one HTTPS origin. Set WEB_URL to that origin, including the scheme. Verify that the proxy preserves Origin, Cookie, and Set-Cookie. Keep separate strong access, refresh, document and OTP secrets. Only use development mode locally.

Before switching staging, confirm that the assigned administrator and receptionists can receive email at their own staff addresses. Replace any seed-only addresses through an authorized account change. Check that the sender can deliver to the recipients. Do not disable verification to regain access.

The new token audiences invalidate existing sessions. Everyone signs in again. The web app keeps a short-lived access token in memory and only a random tab selector in sessionStorage. The refresh credential is an HttpOnly, SameSite=Strict session cookie, Secure outside local development. The cookie path and signed selector bind it to one tab session. Do not log Cookie, Authorization, OTPs or request bodies.

Staff request a code with password and email at POST /api/auth/staff/email-code and submit both plus emailCode to POST /api/auth/staff/login. Refresh and logout use POST /api/auth/session/{sessionId}/refresh (staff use staff/refresh instead) and POST /api/auth/session/{sessionId}/logout with JSON {} and the matching cookie. Other protected endpoints still require a bearer access token.

On staging, use synthetic records. Verify wrong, expired and repeated staff codes are rejected. Check reload and logout across separate staff and patient tabs, then a patient password reset. Confirm a second patient and an unassigned clinician cannot see the first patient's notes, address or booking. Check reassignment removes the former provider's access. If the release fails, restore the previous API and web builds together and revoke old sessions before reopening access.
