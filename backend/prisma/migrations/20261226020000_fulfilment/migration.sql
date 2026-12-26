BEGIN;

CREATE TABLE "FulfilmentEvent" (
  "revision" INTEGER PRIMARY KEY CHECK ("revision" > 0),
  "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "key" TEXT NOT NULL UNIQUE,
  "fingerprint" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "stage" TEXT NOT NULL CHECK ("stage" IN ('packing','ready_for_dispatch','dispatched','in_transit','delivered','hold','release')),
  "date" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "FulfilmentEvent_orderId_revision_idx" ON "FulfilmentEvent"("orderId","revision");
CREATE UNIQUE INDEX "Shipment_consignment_normalized" ON "Shipment" (upper(btrim("consignmentNumber")));

-- The unique allocation is the durable obligation. No retroactive messages.
ALTER TABLE "OrderPaymentAllocation" ADD COLUMN "paidNoticePending" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrderPaymentAllocation" ALTER COLUMN "paidNoticePending" SET DEFAULT true;
CREATE INDEX "OrderPaymentAllocation_paidNoticePending_allocatedAt_idx"
  ON "OrderPaymentAllocation"("paidNoticePending","allocatedAt");

COMMIT;
