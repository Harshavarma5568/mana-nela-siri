ALTER TABLE "Category"
  ADD COLUMN "description" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "seoTitle" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "seoDescription" TEXT NOT NULL DEFAULT '';

CREATE TABLE "ImageUpload" (
  "url" TEXT PRIMARY KEY,
  "key" TEXT NOT NULL,
  "ready" BOOLEAN NOT NULL DEFAULT false,
  "expires" TIMESTAMPTZ(3)
);
CREATE UNIQUE INDEX "ImageUpload_key_key" ON "ImageUpload" ("key");
CREATE INDEX "ImageUpload_expires_idx" ON "ImageUpload" ("expires");
