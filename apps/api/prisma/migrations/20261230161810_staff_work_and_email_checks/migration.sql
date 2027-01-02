CREATE TABLE public.callback_work (
  "callId" TEXT PRIMARY KEY REFERENCES public.intro_calls(id) ON DELETE CASCADE,
  "ownerId" TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  "outcome" TEXT CHECK ("outcome" IN ('NO_ANSWER','CALL_BACK')),
  "followUpAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CHECK (("outcome" IS NULL) = ("followUpAt" IS NULL))
);
CREATE TABLE public.callback_events (
  "id" TEXT PRIMARY KEY,
  "callId" TEXT NOT NULL REFERENCES public.intro_calls(id) ON DELETE CASCADE,
  "actorId" TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  "action" TEXT NOT NULL CHECK ("action" IN ('CLAIM','RELEASE','ASSIGN','NO_ANSWER','CALL_BACK','CONFIRMED','CANCELLED','COMPLETED','RESCHEDULED')),
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE public.email_challenges (
  "addressKey" TEXT PRIMARY KEY,
  "digest" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 5),
  "sentCount" INTEGER NOT NULL DEFAULT 1 CHECK ("sentCount" BETWEEN 1 AND 5),
  "windowStart" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "callback_work_ownerId_idx" ON public.callback_work("ownerId");
CREATE INDEX "callback_work_followUpAt_idx" ON public.callback_work("followUpAt");
CREATE INDEX "callback_events_callId_occurredAt_idx" ON public.callback_events("callId","occurredAt");
CREATE INDEX "callback_events_actorId_idx" ON public.callback_events("actorId");
CREATE INDEX "email_challenges_expiresAt_idx" ON public.email_challenges("expiresAt");
CREATE INDEX "intro_calls_status_preferredAt_idx" ON public.intro_calls(status,"preferredAt");
CREATE INDEX "intro_calls_serviceId_idx" ON public.intro_calls("serviceId");
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['callback_work','callback_events','email_challenges'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM %I',t,r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='vedapi_staging') THEN
      EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vedapi_staging',t);
      EXECUTE format('CREATE POLICY app_read ON public.%I FOR SELECT TO vedapi_staging USING (true)',t);
      EXECUTE format('CREATE POLICY app_add ON public.%I FOR INSERT TO vedapi_staging WITH CHECK (true)',t);
      IF t <> 'callback_events' THEN
        EXECUTE format('GRANT UPDATE ON public.%I TO vedapi_staging',t);
        EXECUTE format('CREATE POLICY app_update ON public.%I FOR UPDATE TO vedapi_staging USING (true) WITH CHECK (true)',t);
      END IF;
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='vedapi_staging') THEN
    GRANT DELETE ON public.email_challenges TO vedapi_staging;
    CREATE POLICY app_consume ON public.email_challenges FOR DELETE TO vedapi_staging USING (true);
  END IF;
END $$;
