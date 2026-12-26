BEGIN;

CREATE TABLE "CatalogueRevision" (
  "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
  "revision" INTEGER NOT NULL DEFAULT 0
);
INSERT INTO "CatalogueRevision" ("id") VALUES (1);

CREATE TABLE "Category" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL UNIQUE,
  "visible" BOOLEAN NOT NULL,
  "archived" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL
);
CREATE UNIQUE INDEX "Category_name_ci" ON "Category" (lower(btrim("name")));
INSERT INTO "Category" ("id","name","slug","visible","sortOrder")
VALUES ('oils','Oils','oils',true,0);

ALTER TABLE "Product"
  ADD COLUMN "categoryId" TEXT REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'Draft',
  ADD COLUMN "catalogueVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "seoTitle" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "seoDescription" TEXT NOT NULL DEFAULT '';
UPDATE "Product" SET "categoryId" = 'oils',
  "status" = CASE WHEN "isActive" THEN 'Published' ELSE 'Draft' END;
ALTER TABLE "Product" ALTER COLUMN "categoryId" SET NOT NULL,
  ADD CONSTRAINT "publication_visibility" CHECK (
    "status" IN ('Draft','Published','Unpublished','Archived')
    AND "isActive" = ("status" = 'Published'));

-- Bootstrap only an empty catalogue. Prices and measurements require owner input.
INSERT INTO "Product" ("id","name","slug","categoryId","updatedAt")
SELECT 'oil-' || lower(oil), oil, lower(oil), 'oils', CURRENT_TIMESTAMP
FROM unnest(ARRAY['Sunflower','Groundnut','Kusuma','Coconut','Sesame']) AS oils(oil)
WHERE NOT EXISTS (SELECT 1 FROM "Product");

ALTER TABLE "ProductVariant"
  ADD COLUMN "capacityMl" INTEGER CHECK ("capacityMl" > 0),
  ADD COLUMN "threshold" INTEGER NOT NULL DEFAULT 0 CHECK ("threshold" >= 0),
  ADD CONSTRAINT "available_nonnegative" CHECK ("stockQuantity" >= 0);
CREATE UNIQUE INDEX "ProductVariant_sku_ci" ON "ProductVariant" (upper(btrim("sku")));
ALTER TABLE "StockMovement"
  ADD COLUMN "adjustmentKey" TEXT UNIQUE,
  ADD COLUMN "adjustment" JSONB,
  ADD COLUMN "revision" INTEGER UNIQUE;

-- Payment consumption changes physical stock without changing available units.
CREATE FUNCTION advance_inventory_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "CatalogueRevision" SET "revision" = "revision" + 1 WHERE "id" = 1;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_sale_revision AFTER UPDATE OF "status" ON "StockReservation"
FOR EACH ROW WHEN (OLD."status" = 'ACTIVE' AND NEW."status" = 'CONSUMED')
EXECUTE FUNCTION advance_inventory_revision();

COMMIT;
