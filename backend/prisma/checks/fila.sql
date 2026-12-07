-- Comprobación de la migración 20261208000000_salones_fila (turnos del salón).
-- Correr contra una base DESECHABLE con todas las migraciones aplicadas:
--   psql -v ON_ERROR_STOP=1 -f backend/prisma/checks/fila.sql "$DATABASE_URL"
-- Crea sus propios datos dentro de una transacción y la deshace al final (ROLLBACK). Imprime "OK fila".
BEGIN;

DO $$
DECLARE
  co TEXT := gen_random_uuid()::text;
  br TEXT := gen_random_uuid()::text;
  us TEXT := gen_random_uuid()::text;
  tk TEXT := gen_random_uuid()::text;
  inv TEXT := gen_random_uuid()::text;
  it TEXT := gen_random_uuid()::text;
  ok BOOLEAN;
BEGIN
  INSERT INTO "companies" ("id", "name", "updatedAt") VALUES (co, 'Prueba fila', CURRENT_TIMESTAMP);
  INSERT INTO "branches" ("id", "companyId", "name", "isDefault", "updatedAt") VALUES (br, co, 'Principal', true, CURRENT_TIMESTAMP);
  INSERT INTO "users" ("id", "companyId", "email", "passwordHash", "role", "updatedAt") VALUES (us, co, us || '@prueba.test', 'x', 'barber', CURRENT_TIMESTAMP);
  INSERT INTO "service_tickets" ("id", "companyId", "branchId", "dayKey", "number", "customerName", "barberId", "services", "durationMinutes", "updatedAt")
    VALUES (tk, co, br, '2026-12-08', 1, 'Cliente', us, '[]', 30, CURRENT_TIMESTAMP);
  INSERT INTO "invoices" ("id", "companyId", "orderNumber", "updatedAt") VALUES (inv, co, 'F-1', CURRENT_TIMESTAMP);
  INSERT INTO "invoice_items" ("id", "invoiceId", "productName", "quantity", "unitPrice", "subtotal", "barberId")
    VALUES (it, inv, 'Corte', 1, 300, 300, us);

  -- 1. El número del día no se repite en la sucursal
  ok := false;
  BEGIN
    INSERT INTO "service_tickets" ("id", "companyId", "branchId", "dayKey", "number", "customerName", "services", "durationMinutes", "updatedAt")
      VALUES (gen_random_uuid()::text, co, br, '2026-12-08', 1, 'Otro', '[]', 30, CURRENT_TIMESTAMP);
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 1: se aceptó un número repetido'; END IF;

  -- 2. El CHECK rechaza un status inválido
  ok := false;
  BEGIN
    UPDATE "service_tickets" SET "status" = 'x' WHERE id = tk;
  EXCEPTION WHEN check_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 2: se aceptó status = x'; END IF;

  -- 3. Un barbero no tiene dos turnos en servicio
  UPDATE "service_tickets" SET "status" = 'in_service' WHERE id = tk;
  ok := false;
  BEGIN
    INSERT INTO "service_tickets" ("id", "companyId", "branchId", "dayKey", "number", "customerName", "barberId", "services", "durationMinutes", "status", "updatedAt")
      VALUES (gen_random_uuid()::text, co, br, '2026-12-08', 2, 'Otro', us, '[]', 30, 'in_service', CURRENT_TIMESTAMP);
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLO 3: el barbero quedó con dos turnos en servicio'; END IF;

  -- 4. Borrar al barbero deja el turno con barberId nulo
  DELETE FROM "users" WHERE id = us;
  IF (SELECT "barberId" FROM "service_tickets" WHERE id = tk) IS NOT NULL THEN
    RAISE EXCEPTION 'FALLO 4: el turno conservó el barbero borrado';
  END IF;

  -- 5. Y la línea de factura también queda con barberId nulo
  IF (SELECT "barberId" FROM "invoice_items" WHERE id = it) IS NOT NULL THEN
    RAISE EXCEPTION 'FALLO 5: la línea de factura conservó el barbero borrado';
  END IF;

  RAISE NOTICE 'OK fila';
END $$;

ROLLBACK;
