-- Comprobación de los disparadores de almacenes (migración 20261203000000_almacenes).
-- Desde 20261205000000_lotes el único es (warehouseId, productId, variantId, lotId) NULLS NOT DISTINCT, y es el que usa addStock.
-- Correr contra una base DESECHABLE con todas las migraciones aplicadas:
--   psql -v ON_ERROR_STOP=1 -f backend/prisma/checks/almacenes.sql "$DATABASE_URL"
-- Crea sus propios datos dentro de una transacción y la deshace al final (ROLLBACK). Imprime "OK almacenes".
BEGIN;

DO $$
DECLARE
  co TEXT := gen_random_uuid()::text;
  br TEXT := gen_random_uuid()::text;
  w1 TEXT := gen_random_uuid()::text;
  w2 TEXT := gen_random_uuid()::text;
  pa TEXT := gen_random_uuid()::text;
  pb TEXT := gen_random_uuid()::text;
  va TEXT := gen_random_uuid()::text;
  n INT;
  ok BOOLEAN;
  guard_msg CONSTANT TEXT := 'La existencia se mueve por almacén (warehouse_stock)';
BEGIN
  -- 1. Tras el llenado (y en cualquier momento): cada total es la suma de sus filas
  IF EXISTS (SELECT 1 FROM "products" p WHERE p."stock" <> COALESCE((SELECT SUM(s."quantity") FROM "warehouse_stock" s WHERE s."productId" = p."id" AND s."variantId" IS NULL), 0)) THEN
    RAISE EXCEPTION 'FALLO 1: products.stock no es la suma de warehouse_stock';
  END IF;
  IF EXISTS (SELECT 1 FROM "product_variants" v WHERE v."stock" <> COALESCE((SELECT SUM(s."quantity") FROM "warehouse_stock" s WHERE s."variantId" = v."id"), 0)) THEN
    RAISE EXCEPTION 'FALLO 1: product_variants.stock no es la suma de warehouse_stock';
  END IF;
  IF EXISTS (SELECT 1 FROM "companies" c WHERE (SELECT COUNT(*) FROM "warehouses" w WHERE w."companyId" = c."id" AND w."isDefault") <> 1
                                         OR (SELECT COUNT(*) FROM "warehouses" w WHERE w."companyId" = c."id" AND w."type" = 'transito') <> 1) THEN
    RAISE EXCEPTION 'FALLO 1: una empresa no tiene exactamente un Principal y un En tránsito';
  END IF;

  -- Datos de prueba
  INSERT INTO "companies" ("id", "name", "updatedAt") VALUES (co, 'Prueba almacenes', CURRENT_TIMESTAMP);
  INSERT INTO "branches" ("id", "companyId", "name", "isDefault", "updatedAt") VALUES (br, co, 'Principal', true, CURRENT_TIMESTAMP);
  INSERT INTO "warehouses" ("id", "companyId", "branchId", "name", "isDefault", "updatedAt") VALUES (w1, co, br, 'Principal', true, CURRENT_TIMESTAMP);
  INSERT INTO "warehouses" ("id", "companyId", "branchId", "name", "updatedAt") VALUES (w2, co, br, 'Sur', CURRENT_TIMESTAMP);

  -- Un segundo almacén por defecto para la misma empresa choca con el único parcial
  ok := false;
  BEGIN
    INSERT INTO "warehouses" ("id", "companyId", "branchId", "name", "isDefault", "updatedAt") VALUES (gen_random_uuid()::text, co, br, 'Otro', true, CURRENT_TIMESTAMP);
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO: se aceptó un segundo almacén por defecto para la misma empresa'; END IF;

  -- 5. INSERT de un producto con stock 0 funciona (y de una variante)
  INSERT INTO "products" ("id", "companyId", "name", "updatedAt") VALUES (pa, co, 'Taza', CURRENT_TIMESTAMP);
  INSERT INTO "products" ("id", "companyId", "name", "updatedAt") VALUES (pb, co, 'Plato', CURRENT_TIMESTAMP);
  INSERT INTO "product_variants" ("id", "productId", "name") VALUES (va, pa, 'Roja');

  -- INSERT de un producto con stock distinto de 0 falla
  ok := false;
  BEGIN
    INSERT INTO "products" ("id", "companyId", "name", "stock", "updatedAt") VALUES (gen_random_uuid()::text, co, 'Malo', 3, CURRENT_TIMESTAMP);
  EXCEPTION WHEN OTHERS THEN ok := SQLERRM = guard_msg;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 5: INSERT de producto con stock 3 no falló con el mensaje del disparador'; END IF;

  -- 2. Sumar con el mismo INSERT … ON CONFLICT de warehouseStock.addStock, en dos almacenes
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, w1, pa, NULL, 5, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, w2, pa, NULL, 2, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  -- choca con la fila de w1: suma (con un double, como lo manda Prisma)
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, w1, pa, NULL, 1.5::float8, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  SELECT COUNT(*) INTO n FROM "warehouse_stock" WHERE "warehouseId" = w1 AND "productId" = pa AND "variantId" IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'FALLO 2: ON CONFLICT creó % filas en vez de 1', n; END IF;
  IF (SELECT "stock" FROM "products" WHERE "id" = pa) <> 8.5 THEN RAISE EXCEPTION 'FALLO 2: producto debía quedar en 8.5'; END IF;

  -- Variante en dos almacenes: suma a la variante, no al producto
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, w1, pa, va, 4, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, w2, pa, va, 1, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  IF (SELECT "stock" FROM "product_variants" WHERE "id" = va) <> 5 THEN RAISE EXCEPTION 'FALLO 2: variante debía quedar en 5'; END IF;
  IF (SELECT "stock" FROM "products" WHERE "id" = pa) <> 8.5 THEN RAISE EXCEPTION 'FALLO 2: la variante cambió el total del producto'; END IF;

  -- Restar como takeStock (condición en el mismo UPDATE); pedir de más no toca nada
  UPDATE "warehouse_stock" SET "quantity" = "quantity" - 2 WHERE "warehouseId" = w2 AND "productId" = pa AND "variantId" IS NULL AND "quantity" >= 2;
  UPDATE "warehouse_stock" SET "quantity" = "quantity" - 100 WHERE "warehouseId" = w1 AND "productId" = pa AND "variantId" IS NULL AND "quantity" >= 100;
  IF (SELECT "stock" FROM "products" WHERE "id" = pa) <> 6.5 THEN RAISE EXCEPTION 'FALLO 2: producto debía quedar en 6.5 tras restar'; END IF;

  -- Único: una segunda fila sin variante (y sin lote) en el mismo almacén choca
  ok := false;
  BEGIN
    INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "quantity", "updatedAt") VALUES (gen_random_uuid()::text, w1, pa, 1, now());
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 2: el único (warehouseId, productId, variantId, lotId) no rechazó el duplicado sin variante'; END IF;

  -- Cambio de destino en un UPDATE: la fila (w1, variante) pasa a Plato sin variante
  UPDATE "warehouse_stock" SET "productId" = pb, "variantId" = NULL WHERE "warehouseId" = w1 AND "variantId" = va;
  IF (SELECT "stock" FROM "product_variants" WHERE "id" = va) <> 1 THEN RAISE EXCEPTION 'FALLO 2: la variante debía bajar a 1 al mover la fila'; END IF;
  IF (SELECT "stock" FROM "products" WHERE "id" = pb) <> 4 THEN RAISE EXCEPTION 'FALLO 2: Plato debía subir a 4 al mover la fila'; END IF;
  IF (SELECT "stock" FROM "products" WHERE "id" = pa) <> 6.5 THEN RAISE EXCEPTION 'FALLO 2: mover la fila de la variante cambió el total de Taza'; END IF;

  -- 3. Borrar una fila resta
  DELETE FROM "warehouse_stock" WHERE "warehouseId" = w1 AND "productId" = pa AND "variantId" IS NULL;
  IF (SELECT "stock" FROM "products" WHERE "id" = pa) <> 0 THEN RAISE EXCEPTION 'FALLO 3: producto debía quedar en 0 tras borrar la fila'; END IF;

  -- 4. Escribir stock directo falla con el mensaje del disparador
  ok := false;
  BEGIN
    UPDATE "products" SET "stock" = 5 WHERE "id" = pa;
  EXCEPTION WHEN OTHERS THEN ok := SQLERRM = guard_msg;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 4: UPDATE products SET stock = 5 no falló con el mensaje del disparador'; END IF;
  ok := false;
  BEGIN
    UPDATE "product_variants" SET "stock" = 5 WHERE "id" = va;
  EXCEPTION WHEN OTHERS THEN ok := SQLERRM = guard_msg;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 4: UPDATE product_variants SET stock = 5 no falló con el mensaje del disparador'; END IF;

  -- Escrituras que no cambian stock pasan (precio; stock con el mismo valor)
  UPDATE "products" SET "salePrice" = 10, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = pa;
  UPDATE "products" SET "stock" = "stock" WHERE "id" = pa;
  UPDATE "product_variants" SET "salePrice" = 10 WHERE "id" = va;

  -- Invariante sobre todo lo creado
  IF EXISTS (SELECT 1 FROM "products" p WHERE p."stock" <> COALESCE((SELECT SUM(s."quantity") FROM "warehouse_stock" s WHERE s."productId" = p."id" AND s."variantId" IS NULL), 0))
     OR EXISTS (SELECT 1 FROM "product_variants" v WHERE v."stock" <> COALESCE((SELECT SUM(s."quantity") FROM "warehouse_stock" s WHERE s."variantId" = v."id"), 0)) THEN
    RAISE EXCEPTION 'FALLO: total distinto de la suma al final';
  END IF;

  -- Borrar el producto arrastra variante y filas sin error del disparador
  DELETE FROM "products" WHERE "id" = pa;
  SELECT COUNT(*) INTO n FROM "warehouse_stock" WHERE "productId" = pa;
  IF n <> 0 THEN RAISE EXCEPTION 'FALLO: quedaron % filas del producto borrado', n; END IF;

  -- Borrar la empresa arrastra todo (FK NO ACTION de warehouses -> branches no lo impide)
  DELETE FROM "companies" WHERE "id" = co;

  RAISE NOTICE 'OK almacenes';
END $$;

ROLLBACK;
