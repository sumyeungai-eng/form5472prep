-- AlterTable
ALTER TABLE "Filing" ADD COLUMN "partnerIdempotencyKey" TEXT;

-- CreateTable
CREATE TABLE "PartnerAttestation" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "filingId" TEXT NOT NULL,
    "clientEmail" TEXT NOT NULL,
    "linkCreatedAt" TIMESTAMP(3) NOT NULL,
    "version" TEXT NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerAttestation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerApiKey" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PartnerApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerApiRequest" (
    "id" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "ms" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerApiRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Filing_partnerId_partnerIdempotencyKey_key" ON "Filing"("partnerId", "partnerIdempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerAttestation_filingId_linkCreatedAt_key" ON "PartnerAttestation"("filingId", "linkCreatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerApiKey_hash_key" ON "PartnerApiKey"("hash");

-- CreateIndex
CREATE INDEX "PartnerApiKey_partnerId_idx" ON "PartnerApiKey"("partnerId");

-- CreateIndex
CREATE INDEX "PartnerApiRequest_keyId_createdAt_idx" ON "PartnerApiRequest"("keyId", "createdAt");

-- AddForeignKey
ALTER TABLE "PartnerApiKey" ADD CONSTRAINT "PartnerApiKey_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerApiRequest" ADD CONSTRAINT "PartnerApiRequest_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "PartnerApiKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
