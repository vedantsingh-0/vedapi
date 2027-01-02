-- The completed booking itself is the statement row. Only staff actions are stored.
CREATE TABLE public.commission_entries (
  "bookingId" TEXT NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  kind TEXT NOT NULL,
  "amountPaise" INTEGER NOT NULL CHECK ("amountPaise" BETWEEN 1 AND 100000000),
  "actorId" TEXT NOT NULL,
  method TEXT,
  reference TEXT,
  reason TEXT,
  reverses INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("bookingId",version),
  UNIQUE ("bookingId",reverses),
  CHECK (
    (kind = 'FEE' AND method IS NULL AND reference IS NULL AND reverses IS NULL)
    OR (kind = 'PAYMENT' AND method IS NOT NULL AND method IN ('CASH','UPI') AND (method <> 'UPI' OR reference IS NOT NULL) AND reverses IS NULL)
    OR (kind = 'REVERSAL' AND method IS NULL AND reference IS NULL AND reason IS NOT NULL AND reverses IS NOT NULL AND reverses > 0 AND reverses < version)
  )
);
ALTER TABLE public.commission_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commission_entries FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','vedapi_staging'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.commission_entries FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='vedapi_staging') THEN
    GRANT SELECT, INSERT ON public.commission_entries TO vedapi_staging;
    CREATE POLICY app_read ON public.commission_entries FOR SELECT TO vedapi_staging USING (true);
    CREATE POLICY app_add ON public.commission_entries FOR INSERT TO vedapi_staging WITH CHECK (true);
  END IF;
END $$;
