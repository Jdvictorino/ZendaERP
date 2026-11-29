-- Sucursales: alcance por sucursal en usuarios y documentos.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "branchId" TEXT;
ALTER TABLE "invoices" ADD COLUMN "branchId" TEXT;
ALTER TABLE "cash_shifts" ADD COLUMN "branchId" TEXT;
ALTER TABLE "purchase_orders" ADD COLUMN "branchId" TEXT;
ALTER TABLE "inventory_counts" ADD COLUMN "branchId" TEXT;
ALTER TABLE "shipments" ADD COLUMN "branchId" TEXT;

-- CreateIndex
CREATE INDEX "users_companyId_branchId_idx" ON "users"("companyId", "branchId");
CREATE INDEX "invoices_companyId_branchId_idx" ON "invoices"("companyId", "branchId");
CREATE INDEX "cash_shifts_companyId_branchId_idx" ON "cash_shifts"("companyId", "branchId");
CREATE INDEX "purchase_orders_companyId_branchId_idx" ON "purchase_orders"("companyId", "branchId");
CREATE INDEX "inventory_counts_companyId_branchId_idx" ON "inventory_counts"("companyId", "branchId");
CREATE INDEX "shipments_companyId_branchId_idx" ON "shipments"("companyId", "branchId");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Llenado: la sucursal del almacén del documento; si no tiene, la Principal de la empresa. Usuarios quedan en NULL.
UPDATE "invoices" i SET "branchId" = COALESCE(
  (SELECT w."branchId" FROM "warehouses" w WHERE w."id" = i."warehouseId"),
  (SELECT b."id" FROM "branches" b WHERE b."companyId" = i."companyId" AND b."isDefault"));
UPDATE "purchase_orders" o SET "branchId" = COALESCE(
  (SELECT w."branchId" FROM "warehouses" w WHERE w."id" = o."warehouseId"),
  (SELECT b."id" FROM "branches" b WHERE b."companyId" = o."companyId" AND b."isDefault"));
UPDATE "inventory_counts" c SET "branchId" = COALESCE(
  (SELECT w."branchId" FROM "warehouses" w WHERE w."id" = c."warehouseId"),
  (SELECT b."id" FROM "branches" b WHERE b."companyId" = c."companyId" AND b."isDefault"));
UPDATE "cash_shifts" s SET "branchId" =
  (SELECT b."id" FROM "branches" b WHERE b."companyId" = s."companyId" AND b."isDefault");
UPDATE "shipments" s SET "branchId" = COALESCE(
  (SELECT i."branchId" FROM "invoices" i WHERE i."id" = s."invoiceId"),
  (SELECT b."id" FROM "branches" b WHERE b."companyId" = s."companyId" AND b."isDefault"));
