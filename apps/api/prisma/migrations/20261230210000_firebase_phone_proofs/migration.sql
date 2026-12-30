-- One-way, short-lived signup markers only. No phone numbers, OTPs or raw tokens.
CREATE TABLE public.phone_proofs (
  "proofKey" TEXT PRIMARY KEY,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "phone_proofs_expiresAt_idx" ON public.phone_proofs("expiresAt");
ALTER TABLE public.phone_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.phone_proofs FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON public.phone_proofs FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='vedapi_staging') THEN
    GRANT SELECT, INSERT, DELETE ON public.phone_proofs TO vedapi_staging;
    CREATE POLICY app_read ON public.phone_proofs FOR SELECT TO vedapi_staging USING (true);
    CREATE POLICY app_add ON public.phone_proofs FOR INSERT TO vedapi_staging WITH CHECK (true);
    CREATE POLICY app_consume ON public.phone_proofs FOR DELETE TO vedapi_staging
      USING ("expiresAt" < (now() AT TIME ZONE 'UTC'));
  END IF;
END $$;
