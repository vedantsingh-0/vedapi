CREATE TABLE public.academic_records (
  "physiotherapistId" TEXT PRIMARY KEY REFERENCES public.physiotherapists(id) ON DELETE CASCADE,
  "encryptedRollNumber" BYTEA CHECK (octet_length("encryptedRollNumber") BETWEEN 29 AND 348),
  "reviewedAt" TIMESTAMP(3),
  "reviewerId" TEXT REFERENCES public.users(id) ON DELETE RESTRICT,
  "source" TEXT CHECK ("source" IN ('UNIVERSITY_PORTAL', 'REGISTRAR', 'DIGILOCKER')),
  "passingYear" INTEGER CHECK ("passingYear" BETWEEN 1950 AND 9999),
  CHECK (
    ("reviewedAt" IS NULL AND "source" IS NULL AND "reviewerId" IS NULL AND "passingYear" IS NULL AND "encryptedRollNumber" IS NOT NULL)
    OR
    ("reviewedAt" IS NOT NULL AND "source" IS NOT NULL AND "reviewerId" IS NOT NULL AND "passingYear" IS NOT NULL)
  )
);
CREATE INDEX academic_records_reviewerId_idx ON public.academic_records("reviewerId");
ALTER TABLE public.academic_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.academic_records FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.academic_records FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'vedapi_staging') THEN
    GRANT SELECT, INSERT ON public.academic_records TO vedapi_staging;
    GRANT UPDATE ("reviewedAt", "reviewerId", "source", "passingYear") ON public.academic_records TO vedapi_staging;
    CREATE POLICY staging_academic_read ON public.academic_records FOR SELECT TO vedapi_staging USING (true);
    CREATE POLICY staging_academic_create ON public.academic_records FOR INSERT TO vedapi_staging WITH CHECK (true);
    CREATE POLICY staging_academic_review ON public.academic_records FOR UPDATE TO vedapi_staging
      USING ("reviewedAt" IS NULL) WITH CHECK ("reviewedAt" IS NOT NULL);
  END IF;
END $$;
