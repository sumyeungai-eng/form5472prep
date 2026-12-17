ALTER TABLE "Filing" ADD COLUMN "prepaidPaymentRef" TEXT,
ADD COLUMN "prepaidAmountCents" INTEGER,
ADD COLUMN "prepaidTaxYear" INTEGER,
ADD COLUMN "prepaidLivemode" BOOLEAN,
ADD COLUMN "prepaidAt" TIMESTAMP(3),
ADD COLUMN "prepaidSourceFilingId" TEXT,
ADD COLUMN "ownerSsnConfirmedAt" TIMESTAMP(3),
ADD COLUMN "ownerSsnConfirmedBy" TEXT;

CREATE UNIQUE INDEX "Filing_prepaidPaymentRef_key" ON "Filing"("prepaidPaymentRef");
