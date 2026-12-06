-- Comprobación de la migración 20261205000000_lotes (únicos NULLS NOT DISTINCT, FK del lote, totales).
-- Correr contra una base DESECHABLE con todas las migraciones aplicadas:
--   psql -v ON_ERROR_STOP=1 -f backend/prisma/checks/lotes.sql "$DATABASE_URL"
-- Crea sus propios datos dentro de una transacción y la deshace al final (ROLLBACK). Imprime "OK lotes".
BEGIN;

DO $$
DECLARE
  co TEXT := gen_random_uuid()::text;
  br TEXT := gen_random_uuid()::text;
  w1 TEXT := gen_random_uuid()::text;
  w2 TEXT := gen_random_uuid()::text;
  pl TEXT := gen_random_uuid()::text;
  va TEXT := gen_random_uuid()::text;
  ic TEXT := gen_random_uuid()::text;
  la TEXT;
  lb TEXT;
  lv TEXT;
  n INT;
  ok BOOLEAN;
BEGIN
  -- 0. Índices: los dos únicos parciales ya no están y el nuevo es único NULLS NOT DISTINCT
  SELECT COUNT(*) INTO n FROM pg_indexes WHERE tablename = 'warehouse_stock'
    AND indexname IN ('warehouse_stock_warehouseId_productId_key', 'warehouse_stock_warehouseId_variantId_key');
  IF n <> 0 THEN RAISE EXCEPTION 'FALLO 0: quedan % únicos parciales viejos en warehouse_stock', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
                 WHERE c.relname = 'warehouse_stock_unique_key' AND i.indisunique AND i.indnullsnotdistinct) THEN
    RAISE EXCEPTION 'FALLO 0: warehouse_stock_unique_key no es único NULLS NOT DISTINCT';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
                 WHERE c.relname = 'lots_productId_variantId_code_key' AND i.indisunique AND i.indnullsnotdistinct) THEN
    RAISE EXCEPTION 'FALLO 0: lots_productId_variantId_code_key no es único NULLS NOT DISTINCT';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'inventory_count_lines_countId_productId_variantId_key')
     OR NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
                    WHERE c.relname = 'inventory_count_lines_countId_productId_variantId_lotId_key' AND i.indisunique AND i.indnullsnotdistinct) THEN
    RAISE EXCEPTION 'FALLO 0: el único de las líneas de conteo no es (countId, productId, variantId, lotId) NULLS NOT DISTINCT';
  END IF;

  -- Datos de prueba: empresa con dos almacenes, producto con lotes y una variante
  INSERT INTO "companies" ("id", "name", "updatedAt") VALUES (co, 'Prueba lotes', CURRENT_TIMESTAMP);
  INSERT INTO "branches" ("id", "companyId", "name", "isDefault", "updatedAt") VALUES (br, co, 'Principal', true, CURRENT_TIMESTAMP);
  INSERT INTO "warehouses" ("id", "companyId", "branchId", "name", "isDefault", "updatedAt") VALUES (w1, co, br, 'Principal', true, CURRENT_TIMESTAMP);
  INSERT INTO "warehouses" ("id", "companyId", "branchId", "name", "updatedAt") VALUES (w2, co, br, 'Sur', CURRENT_TIMESTAMP);
  INSERT INTO "products" ("id", "companyId", "name", "tracksLots", "updatedAt") VALUES (pl, co, 'Leche', true, CURRENT_TIMESTAMP);
  INSERT INTO "product_variants" ("id", "productId", "name") VALUES (va, pl, 'Litro');

  -- 1. Lotes con el mismo INSERT … ON CONFLICT DO NOTHING de lots.findOrCreateLot (repetirlo no duplica ni cambia el vencimiento)
  INSERT INTO "lots" ("id", "companyId", "productId", "variantId", "code", "expiresAt", "createdAt")
    VALUES (gen_random_uuid()::text, co, pl, NULL, 'A-01', (CURRENT_DATE + 5)::text::date, now())
    ON CONFLICT ("productId", "variantId", "code") DO NOTHING;
  INSERT INTO "lots" ("id", "companyId", "productId", "variantId", "code", "expiresAt", "createdAt")
    VALUES (gen_random_uuid()::text, co, pl, NULL, 'A-01', (CURRENT_DATE + 90)::text::date, now())
    ON CONFLICT ("productId", "variantId", "code") DO NOTHING;
  SELECT COUNT(*) INTO n FROM "lots" WHERE "productId" = pl AND "variantId" IS NULL AND "code" = 'A-01';
  IF n <> 1 THEN RAISE EXCEPTION 'FALLO 1: ON CONFLICT del lote dejó % filas en vez de 1', n; END IF;
  SELECT "id" INTO la FROM "lots" WHERE "productId" = pl AND "variantId" IS NULL AND "code" = 'A-01';
  IF (SELECT "expiresAt" FROM "lots" WHERE "id" = la) <> CURRENT_DATE + 5 THEN RAISE EXCEPTION 'FALLO 1: el ON CONFLICT cambió el vencimiento'; END IF;
  lb := gen_random_uuid()::text;
  INSERT INTO "lots" ("id", "companyId", "productId", "code", "expiresAt") VALUES (lb, co, pl, 'B-01', CURRENT_DATE - 3);
  -- El mismo código en la variante es otro lote
  lv := gen_random_uuid()::text;
  INSERT INTO "lots" ("id", "companyId", "productId", "variantId", "code", "expiresAt") VALUES (lv, co, pl, va, 'A-01', CURRENT_DATE + 30);
  -- Un código repetido sin variante choca (NULLS NOT DISTINCT)
  ok := false;
  BEGIN
    INSERT INTO "lots" ("id", "companyId", "productId", "code", "expiresAt") VALUES (gen_random_uuid()::text, co, pl, 'B-01', CURRENT_DATE);
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 1: se aceptó un código de lote repetido sin variante'; END IF;

  -- 2. Sumar con el mismo INSERT … ON CONFLICT de warehouseStock.addStock: varios lotes y "Sin lote" en dos almacenes
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "lotId", "quantity", "updatedAt")
    SELECT gen_random_uuid()::text, x.w, pl, x.v, x.l, x.q, now()
    FROM (VALUES (w1, NULL::text, NULL::text, 2::float8), (w1, NULL, la, 3), (w1, NULL, lb, 10), (w2, NULL, la, 4), (w2, NULL, NULL, 1), (w1, va, lv, 5), (w1, va, NULL, 2))
      AS x(w, v, l, q)
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  -- choca con la fila "Sin lote" de w1 (variante y lote NULL): suma (con un double, como lo manda Prisma)
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "lotId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, w1, pl, NULL, NULL, 1.5::float8, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  -- y con la del lote A en w2
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "lotId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, w2, pl, NULL, la, 1, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now();
  SELECT COUNT(*) INTO n FROM "warehouse_stock" WHERE "warehouseId" = w1 AND "productId" = pl AND "variantId" IS NULL AND "lotId" IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'FALLO 2: ON CONFLICT creó % filas "Sin lote" en vez de 1', n; END IF;
  SELECT COUNT(*) INTO n FROM "warehouse_stock" WHERE "productId" = pl;
  IF n <> 7 THEN RAISE EXCEPTION 'FALLO 2: se esperaban 7 filas del producto y hay %', n; END IF;

  -- 3. El total es la suma de sus filas, con lotes y vencidos: 3.5 + 3 + 10 + 5 + 1 = 22.5; la variante 5 + 2 = 7
  IF (SELECT "stock" FROM "products" WHERE "id" = pl) <> 22.5 THEN
    RAISE EXCEPTION 'FALLO 3: el producto debía quedar en 22.5 y quedó %', (SELECT "stock" FROM "products" WHERE "id" = pl);
  END IF;
  IF (SELECT "stock" FROM "product_variants" WHERE "id" = va) <> 7 THEN RAISE EXCEPTION 'FALLO 3: la variante debía quedar en 7'; END IF;

  -- 4. Unicidad con lotId NULL: un duplicado directo choca (sin variante y con variante), igual que uno con lote
  ok := false;
  BEGIN
    INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "quantity", "updatedAt") VALUES (gen_random_uuid()::text, w1, pl, 1, now());
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 4: se aceptó una segunda fila "Sin lote" sin variante'; END IF;
  ok := false;
  BEGIN
    INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt") VALUES (gen_random_uuid()::text, w1, pl, va, 1, now());
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 4: se aceptó una segunda fila "Sin lote" de la variante'; END IF;
  ok := false;
  BEGIN
    INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "lotId", "quantity", "updatedAt") VALUES (gen_random_uuid()::text, w1, pl, la, 1, now());
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 4: se aceptó una segunda fila del lote A'; END IF;

  -- 4b. Conteo: una línea por lote del mismo producto; repetir el lote o "Sin lote" choca (NULLS NOT DISTINCT)
  INSERT INTO "inventory_counts" ("id", "companyId", "number", "name", "scope", "updatedAt") VALUES (ic, co, 1, 'Conteo lotes', '{"type":"todos"}', CURRENT_TIMESTAMP);
  INSERT INTO "inventory_count_lines" ("id", "countId", "productId", "variantId", "lotId") VALUES
    (gen_random_uuid()::text, ic, pl, NULL, la), (gen_random_uuid()::text, ic, pl, NULL, lb), (gen_random_uuid()::text, ic, pl, NULL, NULL),
    (gen_random_uuid()::text, ic, pl, va, lv), (gen_random_uuid()::text, ic, pl, va, NULL);
  ok := false;
  BEGIN
    INSERT INTO "inventory_count_lines" ("id", "countId", "productId", "lotId") VALUES (gen_random_uuid()::text, ic, pl, la);
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 4b: se aceptó una segunda línea de conteo del lote A'; END IF;
  ok := false;
  BEGIN
    INSERT INTO "inventory_count_lines" ("id", "countId", "productId", "variantId") VALUES (gen_random_uuid()::text, ic, pl, va);
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 4b: se aceptó una segunda línea "Sin lote" de la variante'; END IF;

  -- 5. La lectura con bloqueo del reparto (warehouseStock.takeLots): filas de w1 sin variante, con su lote
  SELECT COUNT(*) INTO n FROM (
    SELECT s.id, s."lotId", s.quantity, l.code, l."expiresAt"
    FROM "warehouse_stock" s LEFT JOIN "lots" l ON l.id = s."lotId"
    WHERE s."warehouseId" = w1 AND s."productId" = pl AND s."variantId" IS NOT DISTINCT FROM NULL
    ORDER BY s.id FOR UPDATE OF s) x;
  IF n <> 3 THEN RAISE EXCEPTION 'FALLO 5: la lectura del reparto dio % filas en vez de 3', n; END IF;
  -- Lo vencido (expiresAt < hoy) en w1: el lote B con 10
  IF (SELECT SUM(s.quantity) FROM "warehouse_stock" s JOIN "lots" l ON l.id = s."lotId"
      WHERE s."warehouseId" = w1 AND s."productId" = pl AND l."expiresAt" < CURRENT_DATE) <> 10 THEN
    RAISE EXCEPTION 'FALLO 5: lo vencido en Principal debía ser 10';
  END IF;

  -- Restar como takeStock: el total baja
  UPDATE "warehouse_stock" SET "quantity" = "quantity" - 2 WHERE "warehouseId" = w1 AND "productId" = pl AND "variantId" IS NULL AND "lotId" = la AND "quantity" >= 2;
  IF (SELECT "stock" FROM "products" WHERE "id" = pl) <> 20.5 THEN RAISE EXCEPTION 'FALLO 5: el producto debía quedar en 20.5 tras restar'; END IF;

  -- 6. Un lote con filas de existencia no se borra
  ok := false;
  BEGIN
    DELETE FROM "lots" WHERE "id" = la;
  EXCEPTION WHEN foreign_key_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 6: se borró un lote con existencia'; END IF;

  -- Invariante sobre todo lo creado
  IF EXISTS (SELECT 1 FROM "products" p WHERE p."stock" <> COALESCE((SELECT SUM(s."quantity") FROM "warehouse_stock" s WHERE s."productId" = p."id" AND s."variantId" IS NULL), 0))
     OR EXISTS (SELECT 1 FROM "product_variants" v WHERE v."stock" <> COALESCE((SELECT SUM(s."quantity") FROM "warehouse_stock" s WHERE s."variantId" = v."id"), 0)) THEN
    RAISE EXCEPTION 'FALLO: total distinto de la suma al final';
  END IF;

  -- 7. Borrar la variante arrastra su lote y sus filas; borrar el producto, los suyos (sin error de la FK del lote)
  DELETE FROM "product_variants" WHERE "id" = va;
  SELECT COUNT(*) INTO n FROM "lots" WHERE "id" = lv;
  IF n <> 0 THEN RAISE EXCEPTION 'FALLO 7: quedó el lote de la variante borrada'; END IF;
  DELETE FROM "products" WHERE "id" = pl;
  SELECT COUNT(*) INTO n FROM "lots" WHERE "productId" = pl;
  IF n <> 0 THEN RAISE EXCEPTION 'FALLO 7: quedaron % lotes del producto borrado', n; END IF;

  -- Borrar una empresa con lotes y existencia arrastra todo
  INSERT INTO "products" ("id", "companyId", "name", "tracksLots", "updatedAt") VALUES (pl, co, 'Leche', true, CURRENT_TIMESTAMP);
  INSERT INTO "lots" ("id", "companyId", "productId", "code", "expiresAt") VALUES (la, co, pl, 'A-01', CURRENT_DATE);
  INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "lotId", "quantity", "updatedAt") VALUES (gen_random_uuid()::text, w2, pl, la, 3, now());
  DELETE FROM "companies" WHERE "id" = co;
  SELECT COUNT(*) INTO n FROM "lots" WHERE "companyId" = co;
  IF n <> 0 THEN RAISE EXCEPTION 'FALLO 7: quedaron % lotes de la empresa borrada', n; END IF;

  RAISE NOTICE 'OK lotes';
END $$;

ROLLBACK;
