-- CreateTable
CREATE TABLE "dining_tables" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "dining_tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dining_tabs" (
    "id" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "version" INTEGER NOT NULL DEFAULT 0,
    "invoiceId" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dining_tabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dining_tickets" (
    "id" TEXT NOT NULL,
    "tabId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dining_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dining_tables_companyId_branchId_name_key" ON "dining_tables"("companyId", "branchId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "dining_tabs_invoiceId_key" ON "dining_tabs"("invoiceId");

-- CreateIndex
CREATE INDEX "dining_tabs_tableId_status_idx" ON "dining_tabs"("tableId", "status");

-- CreateIndex
CREATE INDEX "dining_tickets_status_createdAt_idx" ON "dining_tickets"("status", "createdAt");

-- CreateIndex
CREATE INDEX "dining_tickets_tabId_idx" ON "dining_tickets"("tabId");

-- AddForeignKey
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "dining_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dining_tickets" ADD CONSTRAINT "dining_tickets_tabId_fkey" FOREIGN KEY ("tabId") REFERENCES "dining_tabs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "dining_tabs_one_open_per_table" ON "dining_tabs"("tableId") WHERE "status" = 'open';
ALTER TABLE "dining_tabs" ADD CONSTRAINT "dining_tabs_status_check" CHECK ("status" IN ('open', 'closed', 'cancelled'));
ALTER TABLE "dining_tickets" ADD CONSTRAINT "dining_tickets_status_check" CHECK ("status" IN ('pending', 'preparing', 'ready'));
