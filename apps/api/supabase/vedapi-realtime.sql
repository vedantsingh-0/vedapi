-- Run in the same project as DATABASE_URL, AFTER the Prisma migration.
-- Restrict realtime.messages, not public tables. Preserve unrelated channels.
BEGIN;
CREATE SCHEMA IF NOT EXISTS vedapi_private;
REVOKE ALL ON SCHEMA vedapi_private FROM PUBLIC;
GRANT USAGE ON SCHEMA vedapi_private TO authenticated;

CREATE OR REPLACE FUNCTION vedapi_private.trip_allowed(permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.home_visits h
    JOIN public.bookings b ON b.id = h."bookingId"
    JOIN public.patients p ON p.id = b."patientId"
    JOIN public.physiotherapists t ON t.id = b."physiotherapistId"
    JOIN public.users u ON u.id = (SELECT auth.jwt()->>'vedapi_actor')
    WHERE b.id = (SELECT auth.jwt()->>'vedapi_visit')
      AND (SELECT realtime.topic()) = 'vedapi:trip:' || b.id
      AND (SELECT auth.jwt()->>'vedapi_access') = permission
      AND b."visitType" = 'HOME_VISIT' AND b.status = 'CONFIRMED'
      AND h.status = 'ON_THE_WAY' AND h."onTheWayAt" <= (now() AT TIME ZONE 'UTC')
      AND h."onTheWayAt" > (now() AT TIME ZONE 'UTC') - interval '2 hours'
      AND u."accountStatus" = 'ACTIVE'
      AND ((permission = 'send' AND u.role = 'PHYSIOTHERAPIST'
        AND t."userId" = u.id AND t."isActive" AND t."verificationStatus" = 'VERIFIED')
        OR (permission = 'receive' AND u.role = 'PATIENT'
        AND p."userId" = u.id AND p."isActive"))
  );
$$;
REVOKE ALL ON FUNCTION vedapi_private.trip_allowed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vedapi_private.trip_allowed(text) TO authenticated;

DROP POLICY IF EXISTS vedapi_trip_receive ON realtime.messages;
DROP POLICY IF EXISTS vedapi_trip_send ON realtime.messages;
DROP POLICY IF EXISTS vedapi_trip_receive_guard ON realtime.messages;
DROP POLICY IF EXISTS vedapi_trip_send_guard ON realtime.messages;
CREATE POLICY vedapi_trip_receive ON realtime.messages FOR SELECT TO authenticated
  USING (extension = 'broadcast' AND (SELECT vedapi_private.trip_allowed('receive')));
CREATE POLICY vedapi_trip_send ON realtime.messages FOR INSERT TO authenticated
  WITH CHECK (extension = 'broadcast' AND (SELECT vedapi_private.trip_allowed('send')));
-- An existing broad permissive policy must not bypass these restrictions.
CREATE POLICY vedapi_trip_receive_guard ON realtime.messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT realtime.topic()) NOT LIKE 'vedapi:trip:%'
    OR (extension = 'broadcast' AND (SELECT vedapi_private.trip_allowed('receive'))));
CREATE POLICY vedapi_trip_send_guard ON realtime.messages AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT realtime.topic()) NOT LIKE 'vedapi:trip:%'
    OR (extension = 'broadcast' AND (SELECT vedapi_private.trip_allowed('send'))));
COMMIT;
