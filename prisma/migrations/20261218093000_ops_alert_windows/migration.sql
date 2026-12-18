CREATE TABLE "OpsAlertWindow" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "reports" TIMESTAMP(3)[],
    "mutedUntil" TIMESTAMP(3) NOT NULL,
    "claim" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "OpsAlertWindow_updatedAt_idx" ON "OpsAlertWindow"("updatedAt");
