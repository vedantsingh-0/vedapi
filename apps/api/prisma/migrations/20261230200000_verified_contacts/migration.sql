-- A verified mobile account need not have an email or a fabricated inbox.
ALTER TABLE public.users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE public.users ADD CONSTRAINT users_verified_mobile_without_email
  CHECK (email IS NOT NULL OR (
    role IN ('PATIENT', 'PHYSIOTHERAPIST') AND phone IS NOT NULL
    AND phone ~ '^\+91[6-9][0-9]{9}$' AND "phoneVerified" IS NOT NULL
  ));
