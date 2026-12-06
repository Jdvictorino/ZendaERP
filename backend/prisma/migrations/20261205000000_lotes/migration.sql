-- Lotes y vencimientos. Escrita a mano: los únicos NULLS NOT DISTINCT no los expresa Prisma (van como @@index).
-- Nunca aceptar una migración de drift de prisma migrate dev: borraría estos únicos.
-- Las filas de existencia que ya hay quedan con lotId NULL ("Sin lote"); los disparadores de almacenes no cambian.

-- AlterTable
ALTER TABLE "products" ADD COLUMN "tracksLots" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "warehouse_stock" ADD COLUMN "lotId" TEXT;
ALTER TABLE "invoice_items" ADD COLUMN "lots" JSONB;
ALTER TABLE "stock_transfer_lines" ADD COLUMN "lots" JSONB;
ALTER TABLE "inventory_count_lines" ADD COLUMN "lotId" TEXT;

-- CreateTable
CREATE TABLE "lots" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "code" TEXT NOT NULL,
    "expiresAt" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lots_productId_variantId_code_key" ON "lots"("productId", "variantId", "code") NULLS NOT DISTINCT;
CREATE INDEX "lots_companyId_expiresAt_idx" ON "lots"("companyId", "expiresAt");
-- Los dos únicos parciales de almacenes pasan a un solo único con el lote (NULL = sin variante / "Sin lote").
DROP INDEX "warehouse_stock_warehouseId_productId_key";
DROP INDEX "warehouse_stock_warehouseId_variantId_key";
CREATE UNIQUE INDEX "warehouse_stock_unique_key" ON "warehouse_stock"("warehouseId", "productId", "variantId", "lotId") NULLS NOT DISTINCT;
-- Conteo: una línea por lote (NULL = sin variante / "Sin lote"). Las líneas ya son únicas por producto o variante.
DROP INDEX "inventory_count_lines_countId_productId_variantId_key";
CREATE UNIQUE INDEX "inventory_count_lines_countId_productId_variantId_lotId_key" ON "inventory_count_lines"("countId", "productId", "variantId", "lotId") NULLS NOT DISTINCT;
CREATE INDEX "warehouse_stock_lotId_idx" ON "warehouse_stock"("lotId");
CREATE INDEX "inventory_count_lines_lotId_idx" ON "inventory_count_lines"("lotId");

-- AddForeignKey
ALTER TABLE "lots" ADD CONSTRAINT "lots_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lots" ADD CONSTRAINT "lots_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- NO ACTION (no RESTRICT), como en almacenes: un lote con filas de existencia no se borra, y se revisa al final de la
-- sentencia, así el borrado en cascada de un producto o de una empresa no choca.
ALTER TABLE "warehouse_stock" ADD CONSTRAINT "warehouse_stock_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "lots"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "lots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
