BEGIN;
CREATE TABLE "NoticeRead" (
  "adminId" TEXT NOT NULL REFERENCES "AdminUser"(id) ON DELETE CASCADE,
  "noticeId" TEXT NOT NULL REFERENCES "NotificationLog"(id) ON DELETE CASCADE,
  "readAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("adminId", "noticeId")
);

-- An allocation is unique per order. Reuse any earlier channel's log entry.
-- The deferred trigger sees final capture reconciliation and rolls back with it.
CREATE VIEW "VerifiedPaidAllocation" AS
SELECT a.id, a."orderId", a."allocatedAt"
FROM "OrderPaymentAllocation" a
JOIN "Order" o ON o.id = a."orderId"
JOIN "PaymentCapture" c ON c.id = a."paymentCaptureId"
JOIN "Payment" p ON p.id = c."paymentId" AND p."orderId" = o.id
WHERE c."reconciliationStatus" = 'ALLOCATED_TO_ORDER'
  AND p.status = 'CAPTURED' AND p."reconciliationStatus" = 'RESOLVED'
  AND c."gatewayPaymentId" = p."gatewayPaymentId"
  AND c.currency = 'INR' AND p.currency = 'INR'
  AND c."amountPaise" = o."totalPaise" AND p."amountPaise" = o."totalPaise";

CREATE FUNCTION record_paid_notice(target TEXT) RETURNS VOID LANGUAGE SQL AS $$
  WITH inserted AS (
    INSERT INTO "NotificationLog"
      (id,"allocationId","orderId",channel,status,recipient,template,"createdAt","updatedAt")
    SELECT 'paid_' || a.id,a.id,a."orderId",'ADMIN','DELIVERED','OWNER','PAID_ORDER',a."allocatedAt",now()
    FROM "VerifiedPaidAllocation" a WHERE target IS NULL OR a.id = target
    ON CONFLICT ("allocationId") DO NOTHING
    RETURNING id
  )
  INSERT INTO "NoticeEvent"(id,"noticeId",status,version)
    SELECT 'initial_' || id,id,'DELIVERED',1 FROM inserted;
  UPDATE "OrderPaymentAllocation" a SET "paidNoticePending" = false
    WHERE (target IS NULL OR a.id = target) AND a."paidNoticePending"
      AND EXISTS (SELECT 1 FROM "NotificationLog" n WHERE n."allocationId" = a.id);
$$;

CREATE FUNCTION paid_notice_after_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM record_paid_notice(NEW.id);
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER paid_notice_insert AFTER INSERT ON "OrderPaymentAllocation"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION paid_notice_after_allocation();
SELECT record_paid_notice(NULL);
CREATE INDEX "paid_notice_history" ON "NotificationLog" ("createdAt" DESC, id DESC)
  WHERE "allocationId" IS NOT NULL;
COMMIT;
