-- Servicios: un producto con duración que no lleva existencia (es un kit sin receta obligatoria).
ALTER TABLE products ADD COLUMN "isService" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "durationMinutes" INTEGER;
ALTER TABLE products ADD CONSTRAINT products_service_is_kit CHECK (NOT "isService" OR ("isKit" AND "durationMinutes" IS NOT NULL AND "durationMinutes" BETWEEN 5 AND 600));

-- Barberos: QR de entrada por sucursal. El DEFAULT llena las filas existentes (se evalúa por fila) y las nuevas,
-- también las que se crean por SQL; gen_random_uuid usa el generador seguro de Postgres.
ALTER TABLE branches ADD COLUMN "staffQrToken" TEXT NOT NULL DEFAULT md5(gen_random_uuid()::text);
CREATE UNIQUE INDEX "branches_staffQrToken_key" ON branches ("staffQrToken");

-- Presencia de los barberos: una fila por entrada; checkOutAt nulo = presente.
CREATE TABLE "staff_presence" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "checkInAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkOutAt" TIMESTAMPTZ(3),
    "shiftId" TEXT,

    CONSTRAINT "staff_presence_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "staff_presence" ADD CONSTRAINT "staff_presence_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_presence" ADD CONSTRAINT "staff_presence_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_presence" ADD CONSTRAINT "staff_presence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Una sola presencia abierta por barbero (único parcial: solo en el SQL)
CREATE UNIQUE INDEX "staff_presence_open_user_key" ON "staff_presence" ("userId") WHERE "checkOutAt" IS NULL;
CREATE INDEX "staff_presence_branchId_checkOutAt_idx" ON "staff_presence" ("branchId", "checkOutAt");
