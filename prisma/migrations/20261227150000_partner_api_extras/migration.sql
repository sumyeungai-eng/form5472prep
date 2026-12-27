-- Partner API: test keys and Form 7004 orders.
-- AlterTable
ALTER TABLE "PartnerApiKey" ADD COLUMN     "test" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Filing" ADD COLUMN     "testStatus" TEXT;

-- AlterTable
ALTER TABLE "ExtensionApplication" ADD COLUMN     "chargingAt" TIMESTAMP(3),
ADD COLUMN     "partnerId" TEXT,
ADD COLUMN     "partnerIdempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ExtensionApplication_partnerId_partnerIdempotencyKey_key" ON "ExtensionApplication"("partnerId", "partnerIdempotencyKey");

-- AddForeignKey
ALTER TABLE "ExtensionApplication" ADD CONSTRAINT "ExtensionApplication_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A test filing can never become a real order, whoever tries.
ALTER TABLE "Filing" ADD CONSTRAINT "Filing_test_stays_draft" CHECK ("testStatus" IS NULL OR "status" = 'DRAFT');
