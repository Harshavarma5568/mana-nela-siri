BEGIN;
CREATE TABLE "PushDevice" (
  id TEXT PRIMARY KEY,
  "adminId" TEXT NOT NULL REFERENCES "AdminUser"(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  endpoint TEXT UNIQUE NOT NULL,
  auth TEXT NOT NULL,
  p256dh TEXT NOT NULL
);
CREATE INDEX "PushDevice_adminId_idx" ON "PushDevice"("adminId");
CREATE TABLE "PushDelivery" (
  notice TEXT NOT NULL REFERENCES "NotificationLog"(id) ON DELETE CASCADE,
  device TEXT NOT NULL REFERENCES "PushDevice"(id) ON DELETE CASCADE,
  attempts INTEGER NOT NULL DEFAULT 0,
  due TIMESTAMPTZ(3) DEFAULT now(),
  outcome TEXT,
  PRIMARY KEY (notice,device)
);
CREATE INDEX "PushDelivery_due_idx" ON "PushDelivery"(due);
CREATE INDEX "PushDelivery_device_idx" ON "PushDelivery"(device);

CREATE FUNCTION enqueue_admin_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "PushDelivery"(notice, device)
    SELECT NEW.id, d.id FROM "PushDevice" d
    JOIN "AdminUser" u ON u.id = d."adminId"
    WHERE u."isActive" AND u.role='OWNER'
      AND EXISTS (SELECT 1 FROM "VerifiedPaidAllocation" a
        WHERE a.id=NEW."allocationId" AND a."orderId"=NEW."orderId")
    ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER push_paid AFTER INSERT ON "NotificationLog"
  FOR EACH ROW WHEN (NEW."allocationId" IS NOT NULL)
  EXECUTE FUNCTION enqueue_admin_push();

CREATE FUNCTION revoke_admin_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "PushDevice" WHERE "adminId"=NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER push_revoke AFTER UPDATE OF "passwordHash","isActive",role ON "AdminUser"
  FOR EACH ROW WHEN (OLD."passwordHash" IS DISTINCT FROM NEW."passwordHash"
    OR NOT NEW."isActive" OR NEW.role <> 'OWNER')
  EXECUTE FUNCTION revoke_admin_push();
COMMIT;
