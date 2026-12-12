ALTER TABLE "products" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "customers" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "suppliers" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '{}';
