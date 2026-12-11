-- Fila y agenda del salón: turnos/citas por barbero y barbero en cada línea de factura.
-- Los CHECK y el único parcial (service_tickets_one_in_service) solo existen en este SQL, no en schema.prisma.
-- Nunca aceptar una migración de drift de prisma migrate dev que los borre.
-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "barberId" TEXT;

-- CreateTable
CREATE TABLE "service_tickets" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT,
    "customerName" TEXT NOT NULL,
    "customerPhone" TEXT,
    "barberId" TEXT,
    "services" JSONB NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "origin" TEXT NOT NULL DEFAULT 'caja',
    "scheduledAt" TIMESTAMPTZ(3),
    "arrivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "invoiceId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_tickets_invoiceId_key" ON "service_tickets"("invoiceId");

-- CreateIndex
CREATE INDEX "service_tickets_companyId_branchId_dayKey_idx" ON "service_tickets"("companyId", "branchId", "dayKey");

-- CreateIndex
CREATE INDEX "service_tickets_barberId_scheduledAt_idx" ON "service_tickets"("barberId", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "service_tickets_branchId_dayKey_number_key" ON "service_tickets"("branchId", "dayKey", "number");

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Valores permitidos (el esquema de Prisma no expresa CHECK)
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_status_check" CHECK ("status" IN ('waiting', 'in_service', 'done', 'charged', 'cancelled', 'no_show'));
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_origin_check" CHECK ("origin" IN ('caja', 'puerta', 'web'));

-- Un solo turno en servicio por barbero (único parcial: solo en el SQL, el schema de Prisma no lo expresa)
CREATE UNIQUE INDEX "service_tickets_one_in_service" ON "service_tickets"("barberId") WHERE "status" = 'in_service';
