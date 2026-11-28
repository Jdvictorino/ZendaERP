-- AlterTable
ALTER TABLE "products" ADD COLUMN "isKit" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN "kitComponents" JSONB;

-- CreateTable
CREATE TABLE "product_components" (
    "id" TEXT NOT NULL,
    "kitId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "product_components_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_components_componentId_idx" ON "product_components"("componentId");

-- CreateIndex
CREATE UNIQUE INDEX "product_components_kitId_componentId_key" ON "product_components"("kitId", "componentId");

-- AddForeignKey
ALTER TABLE "product_components" ADD CONSTRAINT "product_components_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_components" ADD CONSTRAINT "product_components_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
