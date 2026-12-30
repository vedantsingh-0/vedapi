ALTER TABLE public.users ADD COLUMN "callDeskOnly" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE public.professional_documents (
  "id" TEXT NOT NULL PRIMARY KEY,
  "physiotherapistId" TEXT NOT NULL REFERENCES public.physiotherapists(id) ON DELETE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('REGISTRATION','QUALIFICATION')),
  "mime" TEXT NOT NULL CHECK ("mime" IN ('image/png','image/jpeg','application/pdf')),
  "encrypted" BYTEA NOT NULL CHECK (octet_length("encrypted") BETWEEN 29 AND 2097180),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("physiotherapistId", "kind")
);
ALTER TABLE public.professional_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.professional_documents FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.professional_documents FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'vedapi_staging') THEN
    GRANT SELECT, INSERT ON public.professional_documents TO vedapi_staging;
    CREATE POLICY vedapi_staging_read_documents ON public.professional_documents
      FOR SELECT TO vedapi_staging USING (true);
    CREATE POLICY vedapi_staging_add_documents ON public.professional_documents
      FOR INSERT TO vedapi_staging WITH CHECK (true);
  END IF;
END $$;
