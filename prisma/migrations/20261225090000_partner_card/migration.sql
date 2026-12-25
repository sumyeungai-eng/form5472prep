-- Card a partner saved for API filings, and the lock held while one is charged.
ALTER TABLE "Partner" ADD COLUMN "stripeCustomerId" TEXT,
ADD COLUMN "cardPaymentMethodId" TEXT,
ADD COLUMN "cardLabel" TEXT;
ALTER TABLE "Filing" ADD COLUMN "chargingAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Partner_stripeCustomerId_key" ON "Partner"("stripeCustomerId");
