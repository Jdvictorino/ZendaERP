CREATE TABLE "company_change_history" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "companyId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "recordName" TEXT,
    "action" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "company_change_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_change_history_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "company_change_history_time_idx" ON "company_change_history" ("companyId", "createdAt", "id");
CREATE INDEX "company_change_history_entity_time_idx" ON "company_change_history" ("companyId", "entity", "createdAt", "id");

CREATE FUNCTION capture_company_change() RETURNS trigger
LANGUAGE plpgsql AS $audit$
DECLARE
    before_row jsonb := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
    after_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
    record_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN before_row ELSE after_row END;
    company_id text := CASE WHEN TG_ARGV[0] = 'settings' THEN record_row->>'id' ELSE record_row->>'companyId' END;
    actor_id text;
    actor_name text;
    fields jsonb;
    changed_sections jsonb;
BEGIN
    -- Las eliminaciones por cascada al borrar la empresa ya no tienen un propietario.
    IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM companies WHERE id = company_id) THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(jsonb_object_agg(key, jsonb_build_object('before', before_row->key, 'after', after_row->key)), '{}'::jsonb)
    INTO fields
    FROM unnest(TG_ARGV[2:TG_NARGS - 1]) AS tracked(key)
    WHERE before_row->key IS DISTINCT FROM after_row->key;

    IF TG_ARGV[0] = 'settings' THEN
        SELECT jsonb_agg(key ORDER BY key) INTO changed_sections
        FROM unnest(ARRAY['pricing', 'customerCategories', 'paymentTerms', 'cash', 'collectionReminders', 'inventory',
            'allowCustomization', 'ncfSequences', 'ncf', 'orderMode', 'withholdings', 'smtp']) AS sections(key)
        WHERE before_row->'settings'->key IS DISTINCT FROM after_row->'settings'->key
          AND (key NOT IN ('ncf', 'ncfSequences') OR current_setting('zenda.change_source', true) = 'settings');

        IF changed_sections IS NOT NULL THEN
            fields := fields || jsonb_build_object('settingSections', changed_sections);
        END IF;
        IF before_row->'ecfCertificateB64' IS DISTINCT FROM after_row->'ecfCertificateB64'
           OR before_row->'ecfCertificatePass' IS DISTINCT FROM after_row->'ecfCertificatePass' THEN
            fields := fields || '{"certificateChanged": true}'::jsonb;
        END IF;
        IF before_row->'notifications' IS DISTINCT FROM after_row->'notifications' THEN
            fields := fields || '{"notificationsChanged": true}'::jsonb;
        END IF;
        IF EXISTS (
            SELECT 1 FROM unnest(ARRAY['rnc', 'phone', 'email', 'address', 'logoUrl']) AS private_fields(key)
            WHERE before_row->key IS DISTINCT FROM after_row->key
        ) THEN
            fields := fields || '{"companyContactChanged": true}'::jsonb;
        END IF;
    ELSIF TG_OP = 'UPDATE' AND TG_ARGV[0] = 'user' THEN
        IF before_row->'passwordHash' IS DISTINCT FROM after_row->'passwordHash'
           OR before_row->'pinHash' IS DISTINCT FROM after_row->'pinHash' THEN
            fields := fields || '{"credentialsChanged": true}'::jsonb;
        END IF;
        IF before_row->'email' IS DISTINCT FROM after_row->'email' THEN
            fields := fields || '{"contactChanged": true}'::jsonb;
        END IF;
    ELSIF TG_OP = 'UPDATE' AND TG_ARGV[0] IN ('customer', 'supplier') THEN
        SELECT jsonb_agg(key ORDER BY key) INTO changed_sections
        FROM unnest(ARRAY['rnc', 'identificationNumber', 'exemptionNumber', 'contactName', 'email', 'phone', 'address', 'bankDetails']) AS private_fields(key)
        WHERE before_row->key IS DISTINCT FROM after_row->key;

        IF changed_sections IS NOT NULL THEN
            fields := fields || jsonb_build_object('privateFieldsChanged', changed_sections);
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' AND fields = '{}'::jsonb THEN
        RETURN NULL;
    END IF;

    IF NULLIF(current_setting('zenda.change_company', true), '') = company_id THEN
        actor_id := NULLIF(current_setting('zenda.change_actor', true), '');
        actor_name := NULLIF(current_setting('zenda.change_actor_name', true), '');
    END IF;

    INSERT INTO "company_change_history" ("companyId", entity, "recordId", "recordName", action, "actorId", "actorName", changes)
    VALUES (company_id, TG_ARGV[0], record_row->>'id',
        CASE WHEN TG_ARGV[0] = 'invoice' THEN COALESCE(record_row->>'invoiceNumber', record_row->>'orderNumber')
             WHEN TG_ARGV[0] = 'user' THEN COALESCE(NULLIF(concat_ws(' ', record_row->>'firstName', record_row->>'lastName'), ''), record_row->>'employeeId')
             ELSE record_row->>TG_ARGV[1] END,
        CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'DELETE' THEN 'delete' ELSE 'update' END,
        actor_id, actor_name, fields);
    RETURN NULL;
END;
$audit$;

CREATE TRIGGER "companies_change_history"
AFTER UPDATE OF "name", "currency", "ecfEnabled", "ecfEnvironment", "ecfCertificateB64", "ecfCertificatePass", "settings", "notifications", "rnc", "phone", "email", "address", "logoUrl" ON "companies"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('settings', 'name', 'name', 'currency', 'ecfEnabled', 'ecfEnvironment');

CREATE TRIGGER "users_change_history"
AFTER INSERT OR DELETE OR UPDATE OF "firstName", "lastName", "employeeId", "cargo", "role", "status", "isAdmin", "branchId", "warehouseId", "passwordHash", "pinHash", "email" ON "users"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('user', 'employeeId', 'firstName', 'lastName', 'employeeId', 'cargo', 'role', 'status', 'isAdmin', 'branchId', 'warehouseId');

CREATE TRIGGER "products_change_history"
AFTER INSERT OR DELETE OR UPDATE OF "name", "code", "sku", "barcode", "categoryId", "supplierId", "salePrice", "wholesalePrice", "costPrice", "minStock", "maxStock", "unit", "allowFractions", "taxRate", "isTaxable", "iscIncluded", "status", "isKit", "isService", "tracksLots" ON "products"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('product', 'name', 'name', 'code', 'sku', 'barcode', 'categoryId', 'supplierId', 'salePrice', 'wholesalePrice', 'costPrice', 'minStock', 'maxStock', 'unit', 'allowFractions', 'taxRate', 'isTaxable', 'iscIncluded', 'status', 'isKit', 'isService', 'tracksLots');

CREATE TRIGGER "customers_change_history"
AFTER INSERT OR DELETE OR UPDATE OF "name", "customerCode", "category", "creditLimit", "status", "taxpayerType", "paymentTermId", "remindersOff", "rnc", "email", "phone", "address", "exemptionNumber" ON "customers"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('customer', 'name', 'name', 'customerCode', 'category', 'creditLimit', 'status', 'taxpayerType', 'paymentTermId', 'remindersOff');

CREATE TRIGGER "suppliers_change_history"
AFTER INSERT OR DELETE OR UPDATE OF "name", "supplierType", "status", "rnc", "identificationNumber", "contactName", "email", "phone", "address", "bankDetails" ON "suppliers"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('supplier', 'name', 'name', 'supplierType', 'status');

CREATE TRIGGER "purchase_orders_change_history"
AFTER INSERT OR DELETE OR UPDATE OF "number", "status", "supplierId", "warehouseId", "branchId", "expectedDate", "total" ON "purchase_orders"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('purchase', 'number', 'number', 'status', 'supplierId', 'warehouseId', 'branchId', 'expectedDate', 'total');

CREATE TRIGGER "invoices_change_history"
AFTER INSERT OR DELETE OR UPDATE OF "orderNumber", "invoiceNumber", "status", "isBilled", "ncfNumber", "ncfType", "total", "amountPaid", "creditedAmount", "itbisRetenido", "retencionRenta", "paymentMethod", "paymentTermDays", "dueDate", "branchId" ON "invoices"
FOR EACH ROW EXECUTE FUNCTION capture_company_change('invoice', 'orderNumber', 'orderNumber', 'invoiceNumber', 'status', 'isBilled', 'ncfNumber', 'ncfType', 'total', 'amountPaid', 'creditedAmount', 'itbisRetenido', 'retencionRenta', 'paymentMethod', 'paymentTermDays', 'dueDate', 'branchId');
