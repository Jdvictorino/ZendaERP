-- Almacenes: existencia por almacén. Orden: tablas y columnas -> llenado -> funciones y disparadores
-- (los disparadores van al final para que el llenado no los dispare).

-- CreateTable
CREATE TABLE "branches" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" JSONB,
    "phone" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'normal',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_stock" (
    "id" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warehouse_stock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "fromWarehouseId" TEXT NOT NULL,
    "toWarehouseId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'borrador',
    "notes" TEXT,
    "createdById" TEXT,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3),
    "receivedById" TEXT,
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_lines" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "quantity" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "users" ADD COLUMN "warehouseId" TEXT;
ALTER TABLE "invoices" ADD COLUMN "warehouseId" TEXT;
ALTER TABLE "purchase_orders" ADD COLUMN "warehouseId" TEXT;
ALTER TABLE "inventory_counts" ADD COLUMN "warehouseId" TEXT;

-- CreateIndex
CREATE INDEX "branches_companyId_idx" ON "branches"("companyId");
CREATE INDEX "warehouses_companyId_idx" ON "warehouses"("companyId");
CREATE INDEX "warehouse_stock_productId_idx" ON "warehouse_stock"("productId");
-- Únicos parciales (solo aquí; el schema de Prisma no los puede expresar). El de NULL cubre productos sin variante.
-- Nunca aceptar una migración de "drift" de `prisma migrate dev`: borraría estos únicos.
CREATE UNIQUE INDEX "warehouse_stock_warehouseId_productId_key" ON "warehouse_stock"("warehouseId", "productId") WHERE "variantId" IS NULL;
CREATE UNIQUE INDEX "warehouse_stock_warehouseId_variantId_key" ON "warehouse_stock"("warehouseId", "variantId") WHERE "variantId" IS NOT NULL;
-- Un solo Principal (sucursal y almacén) y un solo En tránsito por empresa
CREATE UNIQUE INDEX "branches_companyId_default_key" ON "branches"("companyId") WHERE "isDefault";
CREATE UNIQUE INDEX "warehouses_companyId_default_key" ON "warehouses"("companyId") WHERE "isDefault";
CREATE UNIQUE INDEX "warehouses_companyId_transito_key" ON "warehouses"("companyId") WHERE "type" = 'transito';
CREATE UNIQUE INDEX "stock_transfers_companyId_number_key" ON "stock_transfers"("companyId", "number");
CREATE INDEX "stock_transfer_lines_transferId_idx" ON "stock_transfer_lines"("transferId");

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- NO ACTION (no RESTRICT): se revisa al final de la sentencia, así el borrado en cascada de una empresa no choca.
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "warehouse_stock" ADD CONSTRAINT "warehouse_stock_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "warehouse_stock" ADD CONSTRAINT "warehouse_stock_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "warehouse_stock" ADD CONSTRAINT "warehouse_stock_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_fromWarehouseId_fkey" FOREIGN KEY ("fromWarehouseId") REFERENCES "warehouses"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_toWarehouseId_fkey" FOREIGN KEY ("toWarehouseId") REFERENCES "warehouses"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "users" ADD CONSTRAINT "users_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Llenado: por empresa, sucursal Principal, almacén Principal y almacén En tránsito
INSERT INTO "branches" ("id", "companyId", "name", "isDefault", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, c."id", 'Principal', true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "companies" c;

INSERT INTO "warehouses" ("id", "companyId", "branchId", "name", "type", "isDefault", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, b."companyId", b."id", 'Principal', 'normal', true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "branches" b;

INSERT INTO "warehouses" ("id", "companyId", "branchId", "name", "type", "isDefault", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, b."companyId", b."id", 'En tránsito', 'transito', false, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "branches" b;

-- Existencia en el Principal: una fila por producto sin variantes, y también por producto con variantes cuyo stock
-- propio no es 0 (si no, products.stock dejaría de ser la suma de sus filas con variantId NULL).
INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
SELECT gen_random_uuid()::text, w."id", p."id", NULL, p."stock", CURRENT_TIMESTAMP
FROM "products" p
JOIN "warehouses" w ON w."companyId" = p."companyId" AND w."isDefault"
WHERE p."stock" <> 0 OR NOT EXISTS (SELECT 1 FROM "product_variants" v WHERE v."productId" = p."id");

-- Una fila por variante
INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
SELECT gen_random_uuid()::text, w."id", v."productId", v."id", v."stock", CURRENT_TIMESTAMP
FROM "product_variants" v
JOIN "products" p ON p."id" = v."productId"
JOIN "warehouses" w ON w."companyId" = p."companyId" AND w."isDefault";

-- Conteos existentes: al Principal
UPDATE "inventory_counts" ic SET "warehouseId" = w."id"
FROM "warehouses" w WHERE w."companyId" = ic."companyId" AND w."isDefault";

-- Disparadores. products.stock = suma de las filas con variantId NULL; product_variants.stock = suma de las de esa
-- variante. Se suma la diferencia (stock = stock + d), nunca SUM(...): con lecturas concurrentes dejaría el total viejo.
CREATE FUNCTION "warehouse_stock_apply"(p_product TEXT, p_variant TEXT, d DECIMAL) RETURNS void AS $$
BEGIN
  IF d = 0 THEN RETURN; END IF;
  -- Si el producto o la variante se está borrando en cascada ya no existe: el UPDATE no toca nada.
  IF p_variant IS NULL THEN
    UPDATE "products" SET "stock" = "stock" + d, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = p_product;
  ELSE
    UPDATE "product_variants" SET "stock" = "stock" + d WHERE "id" = p_variant;
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "warehouse_stock_sync"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM "warehouse_stock_apply"(NEW."productId", NEW."variantId", NEW."quantity");
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM "warehouse_stock_apply"(OLD."productId", OLD."variantId", -OLD."quantity");
  ELSIF NEW."productId" IS DISTINCT FROM OLD."productId" OR NEW."variantId" IS DISTINCT FROM OLD."variantId" THEN
    PERFORM "warehouse_stock_apply"(OLD."productId", OLD."variantId", -OLD."quantity");
    PERFORM "warehouse_stock_apply"(NEW."productId", NEW."variantId", NEW."quantity");
  ELSE
    PERFORM "warehouse_stock_apply"(NEW."productId", NEW."variantId", NEW."quantity" - OLD."quantity");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "warehouse_stock_sync"
AFTER INSERT OR UPDATE OR DELETE ON "warehouse_stock"
FOR EACH ROW EXECUTE FUNCTION "warehouse_stock_sync"();

-- Nadie escribe stock directo: solo el disparador de warehouse_stock (profundidad > 1). Un INSERT con 0 pasa.
CREATE FUNCTION "stock_guard"() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() = 1 AND ((TG_OP = 'INSERT' AND NEW."stock" <> 0) OR (TG_OP = 'UPDATE' AND NEW."stock" IS DISTINCT FROM OLD."stock")) THEN
    RAISE EXCEPTION 'La existencia se mueve por almacén (warehouse_stock)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "products_stock_guard"
BEFORE INSERT OR UPDATE OF "stock" ON "products"
FOR EACH ROW EXECUTE FUNCTION "stock_guard"();

CREATE TRIGGER "product_variants_stock_guard"
BEFORE INSERT OR UPDATE OF "stock" ON "product_variants"
FOR EACH ROW EXECUTE FUNCTION "stock_guard"();
