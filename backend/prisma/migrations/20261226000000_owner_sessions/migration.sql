BEGIN;

CREATE TABLE "AdminSession" (
    "tokenHash" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idleExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("tokenHash"),
    CONSTRAINT "AdminSession_adminId_fkey" FOREIGN KEY ("adminId")
      REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AdminSession_adminId_idx" ON "AdminSession"("adminId");
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");

-- Invalidate sessions even for an out-of-band change followed by reactivation.
CREATE FUNCTION revoke_admin_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "AdminSession" WHERE "adminId" = OLD."id";
  RETURN NEW;
END;
$$;

CREATE TRIGGER admin_security_change
AFTER UPDATE OF "passwordHash", "isActive", "role" ON "AdminUser"
FOR EACH ROW WHEN (
  OLD."passwordHash" IS DISTINCT FROM NEW."passwordHash" OR
  OLD."isActive" IS DISTINCT FROM NEW."isActive" OR
  OLD."role" IS DISTINCT FROM NEW."role"
) EXECUTE FUNCTION revoke_admin_sessions();

COMMIT;
