-- Servicios: un producto con duración que no lleva existencia (es un kit sin receta obligatoria).
ALTER TABLE products ADD COLUMN "isService" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "durationMinutes" INTEGER;
ALTER TABLE products ADD CONSTRAINT products_service_is_kit CHECK (NOT "isService" OR ("isKit" AND "durationMinutes" IS NOT NULL AND "durationMinutes" BETWEEN 5 AND 600));
