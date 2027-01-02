-- Enable pg_cron in the project first. Run as the trusted DB owner.
SELECT cron.schedule('vedapi-trip-checkpoint-expiry', '*/15 * * * *',
  $$DELETE FROM public.trip_checkpoints
    WHERE "recordedAt" < (now() AT TIME ZONE 'UTC') - interval '24 hours'$$);
