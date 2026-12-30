BEGIN;
-- Refuse ambiguous product identities. Existing order lines are immutable snapshots.
DO $$
DECLARE
  oil record;
  target text;
  litre text;
  category text;
BEGIN
  SELECT "categoryId" INTO STRICT category FROM "Product"
    WHERE slug IN ('sesame','sesame-oil');
  UPDATE "Product" SET status='Unpublished', "isActive"=false,
    "catalogueVersion"="catalogueVersion"+1, "updatedAt"=now()
    WHERE slug IN ('sesame','sesame-oil');

  FOR oil IN SELECT * FROM (VALUES
    ('groundnut','Peanut Oil','MNS-PEANUT',55000),
    ('sunflower','Sunflower Oil','MNS-SUN',67500),
    ('kusuma','Kusuma Oil','MNS-KUS',67500),
    ('white-sesame','White Sesame Oil (White Nuvvula Oil)','MNS-WSES',85000),
    ('black-sesame','Black Sesame Oil (Black Nuvvula Oil)','MNS-BSES',85000)
  ) AS oils(base,title,prefix,price)
  LOOP
    IF oil.base IN ('white-sesame','black-sesame') THEN
      INSERT INTO "Product"(id,name,slug,"categoryId","updatedAt")
        VALUES ('oil-'||oil.base,oil.title,oil.base||'-oil',category,now());
    END IF;
    SELECT id INTO STRICT target FROM "Product"
      WHERE slug IN (oil.base, oil.base||'-oil')
        OR (oil.base='groundnut' AND slug IN ('peanut','peanut-oil'));
    UPDATE "Product" SET name=oil.title, "catalogueVersion"="catalogueVersion"+1,
      "updatedAt"=now() WHERE id=target;
    -- Larger packs retain their prices but require explicit owner reactivation.
    UPDATE "ProductVariant" SET "isActive"=false,"updatedAt"=now()
      WHERE "productId"=target AND "capacityMl" IS DISTINCT FROM 1000 AND "isActive";
    litre := (SELECT id FROM "ProductVariant" WHERE "productId"=target AND "capacityMl"=1000);
    IF litre IS NULL THEN
      INSERT INTO "ProductVariant"(id,"productId",sku,"packLabel","capacityMl","pricePaise","updatedAt")
        VALUES (target||'-1l',target,oil.prefix||'-1L','1L',1000,oil.price,now());
    ELSE
      UPDATE "ProductVariant" SET "pricePaise"=oil.price,"updatedAt"=now() WHERE id=litre;
    END IF;
  END LOOP;
  UPDATE "CatalogueRevision" SET revision=revision+1 WHERE id=1;
END $$;
COMMIT;
