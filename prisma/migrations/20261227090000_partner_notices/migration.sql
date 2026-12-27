-- Status notices (webhooks) to partners' own servers.
-- AlterTable
ALTER TABLE "Partner" ADD COLUMN     "webhookSecret" TEXT,
ADD COLUMN     "webhookUrl" TEXT;

-- AlterTable
ALTER TABLE "Filing" ADD COLUMN     "noticedStatus" TEXT;

-- CreateTable
CREATE TABLE "PartnerNotice" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "filingId" TEXT,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),
    "lastResult" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartnerNotice_partnerId_createdAt_idx" ON "PartnerNotice"("partnerId", "createdAt");

-- CreateIndex
CREATE INDEX "PartnerNotice_filingId_idx" ON "PartnerNotice"("filingId");

-- CreateIndex
CREATE INDEX "PartnerNotice_nextAttemptAt_idx" ON "PartnerNotice"("nextAttemptAt");

-- AddForeignKey
ALTER TABLE "PartnerNotice" ADD CONSTRAINT "PartnerNotice_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerNotice" ADD CONSTRAINT "PartnerNotice_filingId_fkey" FOREIGN KEY ("filingId") REFERENCES "Filing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

