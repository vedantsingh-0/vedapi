-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('PATIENT_VIEW', 'PATIENT_LIST', 'PATIENT_CREATE', 'PATIENT_UPDATE', 'PATIENT_ARCHIVE', 'PATIENT_ADDRESS_VIEW', 'PATIENT_ADDRESS_CREATE', 'PATIENT_ADDRESS_UPDATE', 'PATIENT_ADDRESS_DELETE', 'PATIENT_ACCESS_DENIED');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('SUCCESS', 'FAILURE');

-- CreateTable
CREATE TABLE "patient_audit_logs" (
    "id" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorRole" "Role" NOT NULL,
    "action" "AuditAction" NOT NULL,
    "outcome" "AuditOutcome" NOT NULL DEFAULT 'SUCCESS',
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "clinicId" TEXT,
    "requestId" TEXT,
    "reason" TEXT,
    "resultCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_audit_logs_actorUserId_createdAt_idx" ON "patient_audit_logs"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "patient_audit_logs_resourceId_createdAt_idx" ON "patient_audit_logs"("resourceId", "createdAt");

-- CreateIndex
CREATE INDEX "patient_audit_logs_action_createdAt_idx" ON "patient_audit_logs"("action", "createdAt");

-- CreateIndex
CREATE INDEX "patient_audit_logs_createdAt_idx" ON "patient_audit_logs"("createdAt");
