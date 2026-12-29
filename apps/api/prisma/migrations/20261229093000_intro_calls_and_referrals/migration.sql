-- CreateEnum
CREATE TYPE "IntroCallStatus" AS ENUM ('REQUESTED', 'CONFIRMED', 'COMPLETED', 'CANCELLED');

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "referralCode" TEXT,
ADD COLUMN     "referredById" TEXT;

-- CreateTable
CREATE TABLE "intro_calls" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "physiotherapistId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "preferredAt" TIMESTAMP(3) NOT NULL,
    "status" "IntroCallStatus" NOT NULL DEFAULT 'REQUESTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intro_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "intro_calls_patientId_preferredAt_idx" ON "intro_calls"("patientId", "preferredAt");

-- CreateIndex
CREATE INDEX "intro_calls_physiotherapistId_preferredAt_idx" ON "intro_calls"("physiotherapistId", "preferredAt");

-- CreateIndex
CREATE UNIQUE INDEX "patients_referralCode_key" ON "patients"("referralCode");

-- CreateIndex
CREATE INDEX "patients_referredById_idx" ON "patients"("referredById");

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_referredById_fkey" FOREIGN KEY ("referredById") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intro_calls" ADD CONSTRAINT "intro_calls_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intro_calls" ADD CONSTRAINT "intro_calls_physiotherapistId_fkey" FOREIGN KEY ("physiotherapistId") REFERENCES "physiotherapists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intro_calls" ADD CONSTRAINT "intro_calls_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One free introduction per patient, with a replacement allowed after cancellation.
CREATE UNIQUE INDEX "one_free_intro_per_patient" ON "intro_calls"("patientId") WHERE "status" <> 'CANCELLED';
