ALTER TABLE public.professional_documents
ADD COLUMN "encryptedRollNumber" BYTEA
CHECK ("encryptedRollNumber" IS NULL OR
  ("kind" = 'QUALIFICATION' AND octet_length("encryptedRollNumber") BETWEEN 29 AND 348));
