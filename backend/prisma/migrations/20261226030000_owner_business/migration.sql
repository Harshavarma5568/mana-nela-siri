BEGIN;
ALTER TYPE "NotificationStatus" ADD VALUE 'CLAIMED';
ALTER TYPE "NotificationStatus" ADD VALUE 'SENDING';
ALTER TYPE "NotificationStatus" ADD VALUE 'ACCEPTED';
ALTER TYPE "NotificationStatus" ADD VALUE 'DELIVERED';
ALTER TYPE "NotificationStatus" ADD VALUE 'REVIEW';

CREATE TABLE "BusinessSettings" (
  "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "content" JSONB NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
ALTER TABLE "NotificationLog"
  ADD COLUMN "allocationId" TEXT UNIQUE REFERENCES "OrderPaymentAllocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lease" TEXT,
  ADD COLUMN "leaseUntil" TIMESTAMPTZ(3),
  ADD COLUMN "nextAttempt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX "NotificationLog_providerId_key" ON "NotificationLog"("providerId");
CREATE INDEX "NotificationLog_status_nextAttempt_idx" ON "NotificationLog"("status","nextAttempt");
CREATE TABLE "NoticeEvent" (
  "id" TEXT PRIMARY KEY,
  "noticeId" TEXT NOT NULL REFERENCES "NotificationLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "status" "NotificationStatus" NOT NULL,
  "dedupe" TEXT UNIQUE,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("noticeId","version")
);
COMMIT;
