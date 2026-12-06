-- Comprobación de la migración 20261207000000_salones_servicios (QR de sucursal y presencia de barberos).
-- Correr contra una base DESECHABLE con todas las migraciones aplicadas:
--   psql -v ON_ERROR_STOP=1 -f backend/prisma/checks/salones.sql "$DATABASE_URL"
-- Crea sus propios datos dentro de una transacción y la deshace al final (ROLLBACK). Imprime "OK salones".
BEGIN;

DO $$
DECLARE
  co TEXT := gen_random_uuid()::text;
  br TEXT := gen_random_uuid()::text;
  us TEXT := gen_random_uuid()::text;
  ok BOOLEAN;
BEGIN
  -- 1. Ninguna sucursal sin token, y los tokens no se repiten
  IF EXISTS (SELECT 1 FROM branches WHERE "staffQrToken" IS NULL OR "staffQrToken" = '') THEN
    RAISE EXCEPTION 'FALLO 1: hay sucursales sin staffQrToken';
  END IF;
  IF EXISTS (SELECT "staffQrToken" FROM branches GROUP BY 1 HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION 'FALLO 1: staffQrToken repetido';
  END IF;

  -- 2. Una sucursal creada por SQL sin token recibe uno
  INSERT INTO "companies" ("id", "name", "updatedAt") VALUES (co, 'Prueba salones', CURRENT_TIMESTAMP);
  INSERT INTO "branches" ("id", "companyId", "name", "isDefault", "updatedAt") VALUES (br, co, 'Principal', true, CURRENT_TIMESTAMP);
  IF (SELECT length("staffQrToken") FROM branches WHERE id = br) <> 32 THEN
    RAISE EXCEPTION 'FALLO 2: la sucursal nueva no recibió token';
  END IF;

  -- 3. Una sola presencia abierta por barbero; cerrada, puede volver a entrar
  INSERT INTO "users" ("id", "companyId", "email", "passwordHash", "role", "updatedAt") VALUES (us, co, us || '@prueba.test', 'x', 'barber', CURRENT_TIMESTAMP);
  INSERT INTO "staff_presence" ("id", "companyId", "branchId", "userId") VALUES (gen_random_uuid()::text, co, br, us);
  ok := false;
  BEGIN
    INSERT INTO "staff_presence" ("id", "companyId", "branchId", "userId") VALUES (gen_random_uuid()::text, co, br, us);
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 3: se aceptaron dos presencias abiertas del mismo barbero'; END IF;
  UPDATE "staff_presence" SET "checkOutAt" = now() WHERE "userId" = us;
  INSERT INTO "staff_presence" ("id", "companyId", "branchId", "userId") VALUES (gen_random_uuid()::text, co, br, us);

  RAISE NOTICE 'OK salones';
END $$;

ROLLBACK;
