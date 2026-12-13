-- CreateTable
CREATE TABLE "gift_cards" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "lastFour" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "faceValue" DECIMAL(12,2) NOT NULL,
    "balance" DECIMAL(12,2) NOT NULL,
    "issuedById" TEXT NOT NULL,
    "issueInvoiceId" TEXT,
    "validThrough" DATE NOT NULL,
    "activatedAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gift_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gift_card_redemptions" (
    "id" TEXT NOT NULL,
    "giftCardId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "redeemedById" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),

    CONSTRAINT "gift_card_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gift_cards_issueInvoiceId_key" ON "gift_cards"("issueInvoiceId");

-- CreateIndex
CREATE INDEX "gift_cards_companyId_validThrough_idx" ON "gift_cards"("companyId", "validThrough");

-- CreateIndex
CREATE UNIQUE INDEX "gift_cards_companyId_codeHash_key" ON "gift_cards"("companyId", "codeHash");

-- CreateIndex
CREATE INDEX "gift_card_redemptions_invoiceId_idx" ON "gift_card_redemptions"("invoiceId");

-- CreateIndex
CREATE INDEX "gift_card_redemptions_giftCardId_idx" ON "gift_card_redemptions"("giftCardId");

-- AddForeignKey
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_issueInvoiceId_fkey" FOREIGN KEY ("issueInvoiceId") REFERENCES "invoices"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gift_card_redemptions" ADD CONSTRAINT "gift_card_redemptions_giftCardId_fkey" FOREIGN KEY ("giftCardId") REFERENCES "gift_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gift_card_redemptions" ADD CONSTRAINT "gift_card_redemptions_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "gift_cards"
    ADD CONSTRAINT "gift_cards_balance_check" CHECK ("faceValue" > 0 AND "balance" BETWEEN 0 AND "faceValue"),
    ADD CONSTRAINT "gift_cards_payment_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "gift_card_redemptions"
    ADD CONSTRAINT "gift_card_redemptions_amount_check" CHECK ("amount" > 0);
