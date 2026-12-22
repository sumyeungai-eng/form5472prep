ALTER TABLE "Partner" ADD COLUMN "logoKey" TEXT,
ADD COLUMN "accentColor" TEXT,
ADD COLUMN "contactPhone" TEXT,
ADD COLUMN "portalDomain" TEXT,
ADD COLUMN "portalDomainVerifiedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Partner_portalDomain_key" ON "Partner"("portalDomain");
