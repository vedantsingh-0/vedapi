CREATE TABLE "trip_checkpoints" (
  "id" SERIAL PRIMARY KEY,
  "bookingId" TEXT NOT NULL REFERENCES "home_visits"("bookingId") ON DELETE CASCADE ON UPDATE CASCADE,
  "latitude" DOUBLE PRECISION NOT NULL CHECK ("latitude" BETWEEN -90 AND 90),
  "longitude" DOUBLE PRECISION NOT NULL CHECK ("longitude" BETWEEN -180 AND 180),
  "accuracy" DOUBLE PRECISION NOT NULL CHECK ("accuracy" BETWEEN 0 AND 1000),
  "capturedAt" TIMESTAMP(3) NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "trip_checkpoints_bookingId_recordedAt_idx" ON "trip_checkpoints"("bookingId", "recordedAt");
CREATE INDEX "trip_checkpoints_recordedAt_idx" ON "trip_checkpoints"("recordedAt");
-- Only the trusted application database connection may access these.
ALTER TABLE "trip_checkpoints" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "trip_checkpoints" FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.trip_checkpoints FROM %I', r);
    END IF;
  END LOOP;
END $$;
