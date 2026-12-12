-- CreateEnum
CREATE TYPE "OutboxTaskStatus" AS ENUM ('PENDING', 'LEASED', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "FilingYearData" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "EmailLog" ADD COLUMN     "idempotencyKey" TEXT;

-- CreateTable
CREATE TABLE "OutboxTask" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "paymentRef" TEXT NOT NULL,
    "filingId" TEXT,
    "applicationType" TEXT,
    "applicationId" TEXT,
    "payload" JSONB NOT NULL,
    "status" "OutboxTaskStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "runAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboxTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OutboxTask_dedupeKey_key" ON "OutboxTask"("dedupeKey");

-- CreateIndex
CREATE INDEX "OutboxTask_status_runAfter_idx" ON "OutboxTask"("status", "runAfter");

-- CreateIndex
CREATE INDEX "OutboxTask_status_leaseExpiresAt_idx" ON "OutboxTask"("status", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "OutboxTask_paymentRef_idx" ON "OutboxTask"("paymentRef");

-- CreateIndex
CREATE INDEX "OutboxTask_filingId_idx" ON "OutboxTask"("filingId");

-- CreateIndex
CREATE INDEX "EmailLog_idempotencyKey_idx" ON "EmailLog"("idempotencyKey");

