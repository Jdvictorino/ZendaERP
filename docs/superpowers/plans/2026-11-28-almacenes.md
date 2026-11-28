# Almacenes (PR A) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Existencia por almacén, con el total por producto mantenido por la base de datos, ventas, compras, ajustes y conteos por almacén, y transferencias con tránsito.

**Architecture:**
- Tabla `warehouse_stock` como verdad.
- Disparadores de Postgres que suman o restan la diferencia en `products.stock` / `product_variants.stock` y rechazan escrituras directas.
- Servicio `backend/src/services/warehouseStock.js` con las únicas funciones que mueven existencia.
- La API conserva `stock` = total (compatible con 1.1.23) y agrega `warehouseStock` / `warehouseAvailable` para el almacén de trabajo.

**Tech Stack:** Express 4 + Prisma 5.22 + Postgres 16 (ESM), React 19 + Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-almacenes-design.md` (incluye las respuestas al revisor)

## Global Constraints
- Todo texto visible va en español.
- Migración `20261203000000_almacenes`, escrita a mano, en este orden: tablas y columnas → llenado → funciones y disparadores.
- **Modelos:**
  - `Branch` (`branches`): `id`, `companyId`, `name`, `address Json?`, `phone String?`, `isDefault Boolean @default(false)`, `isActive Boolean @default(true)`, `createdAt`, `updatedAt`.
  - `Warehouse` (`warehouses`): `id`, `companyId`, `branchId`, `name`, `type String @default("normal")` (`normal` | `transito`), `isDefault Boolean @default(false)`, `isActive Boolean @default(true)`, `createdAt`, `updatedAt`.
  - `WarehouseStock` (`warehouse_stock`): `id`, `warehouseId` → warehouses (CASCADE), `productId` → products (CASCADE), `variantId String?` → product_variants (CASCADE), `quantity DECIMAL(14,3) DEFAULT 0`, `updatedAt`. Índices únicos parciales: `(warehouseId, productId) WHERE "variantId" IS NULL` y `(warehouseId, variantId) WHERE "variantId" IS NOT NULL`. En el schema de Prisma va `@@index`, porque los parciales viven solo en el SQL.
  - `StockTransfer` (`stock_transfers`): `id`, `companyId`, `number Int` (único por empresa), `fromWarehouseId`, `toWarehouseId`, `status` (`borrador` | `enviada` | `recibida` | `cancelada`), `notes String?`, `createdById`, `sentById`, `sentAt`, `receivedById`, `receivedAt`, `createdAt`, `updatedAt`.
  - `StockTransferLine` (`stock_transfer_lines`): `id`, `transferId` (CASCADE), `productId`, `variantId?`, `quantity DECIMAL(14,3)`.
  - Columnas opcionales `warehouseId` (FK SET NULL) en `users`, `invoices`, `purchase_orders` e `inventory_counts`.
- **Llenado:**
  - por empresa: sucursal "Principal" (`isDefault`), almacén "Principal" (`isDefault`, `normal`) y almacén "En tránsito" (`type 'transito'`);
  - una fila de `warehouse_stock` en el Principal por cada producto sin variantes (`quantity = products.stock`) y por cada variante (`quantity = product_variants.stock`);
  - `inventory_counts."warehouseId"` = Principal para todos los conteos existentes.
- **Disparadores** (el algoritmo es parte del contrato):
  ```sql
  -- AFTER INSERT/UPDATE/DELETE ON warehouse_stock FOR EACH ROW: suma la diferencia (seguro con concurrencia: stock = stock + d)
  -- INSERT: +NEW.quantity a la fila de NEW; DELETE: -OLD.quantity a la de OLD;
  -- UPDATE: si cambió producto/variante, -OLD a la vieja y +NEW a la nueva; si no, +(NEW-OLD).
  -- "la fila" = product_variants (si variantId no es NULL) o products (si es NULL).
  -- BEFORE INSERT OR UPDATE OF stock ON products / product_variants FOR EACH ROW:
  IF pg_trigger_depth() = 1 AND ((TG_OP = 'INSERT' AND NEW.stock <> 0) OR (TG_OP = 'UPDATE' AND NEW.stock IS DISTINCT FROM OLD.stock)) THEN
    RAISE EXCEPTION 'La existencia se mueve por almacén (warehouse_stock)';
  END IF;
  ```
  No se usa `SUM(...)`: con lecturas concurrentes dejaría el total viejo.
- **Almacén de trabajo** (`resolveWarehouse`):
  - si el cuerpo trae un `warehouseId` de la empresa, no de tránsito, se usa ese, aunque esté inactivo (para documentos ya creados y ventas en cola);
  - si no, `user.warehouseId` si está activo;
  - si no, el Principal.
  - Las pantallas solo ofrecen almacenes activos.
- **Mensaje de existencia insuficiente:** `Stock insuficiente para "<nombre>" en <almacén>. Disponible: …, pedido: …` (formato de `takeStock`).
- **Motivos del registro de inventario:**
  - venta, nota de crédito, compra y ajuste: los mismos de hoy;
  - transferencia: `Transferencia #N` (`referenceType 'stockTransfer'`);
  - conteo: `Conteo #N` (sin cambio).
- **Permisos:**
  - almacenes y sucursales: ver `rolesFor('products')`; crear, editar y desactivar `'admin', 'manager'`;
  - transferencias: `rolesFor('products')`; cancelar `'admin', 'manager'`.
- **Prohibido escribir `stock` directo** en `product` o `productVariant` desde el código: todo pasa por `warehouseStock.js`.
- **Pruebas por archivo:** `NODE_OPTIONS=--localstorage-file=$TEMP/ls.json npx vitest run <archivo>`. Build: `npx -y node@22 node_modules/vite/bin/vite.js build`.
- **Commits** con rutas explícitas. Las rutas no tienen prueba contra base de datos. Los disparadores se comprueban con `backend/prisma/checks/almacenes.sql`, que el controlador corre en el servidor contra una base desechable.

## Review Focus
1. Dos ventas simultáneas de un producto desde almacenes distintos: el total baja exactamente la suma (el disparador suma la diferencia, no recalcula). → Tarea 1 (script SQL).
2. Un camino que todavía hace `product.update({ stock })`: falla con el error del disparador, no descuadra. Tras las tareas 2 y 3, un grep de `stock: {` y `stock:` en las escrituras de `backend/src` no deja ninguna fuera de `warehouseStock.js`. → Tareas 2 y 3.
3. Se anula una factura vieja sin almacén: la existencia vuelve al Principal. → Tarea 2.
4. Una transferencia de 10 con 6 en el origen: no sale nada y el mensaje nombra el producto y el almacén; una enviada y recibida deja el total igual. → Tareas 1 y 4.
5. La app 1.1.23 (sin `warehouseId`) vende, ajusta y recibe compras: todo cae en el almacén de trabajo del usuario. → Tareas 2 y 3.

---

### Task 1: Migración, disparadores y servicio de existencia

**Files:**
- Modify `backend/prisma/schema.prisma`.
- Create `backend/prisma/migrations/20261203000000_almacenes/migration.sql`, `backend/prisma/checks/almacenes.sql` y `backend/src/services/warehouseStock.js`.
- Test `test/warehouseStock.spec.js`.

**Produces** (`warehouseStock.js`, todas reciben `tx`):
- `defaultWarehouse(tx, companyId) => warehouse` (Principal) y `transitWarehouse(tx, companyId) => warehouse`.
- `resolveWarehouse(tx, { companyId, user, requestedId }) => warehouse`, con la regla de Global Constraints. Un `requestedId` de otra empresa o de tránsito responde 400 "Almacén no válido".
- `addStock(tx, { warehouseId, productId, variantId = null, quantity })`: crea la fila si falta y suma.
  - Sin `upsert` de Prisma, porque los índices son parciales. Hace `updateMany` con `increment`; si `count === 0`, `create`; si eso choca con un único (P2002), reintenta el `updateMany`.
- `takeStock(tx, { warehouseId, productId, variantId = null, quantity, label })`: `updateMany` con `quantity: { gte }` y `decrement`. Si `count === 0`, lanza 409 con el mensaje de Global Constraints. `label` = nombre del producto (con variante); si no viene, se busca.
- `moveStock(tx, { fromId, toId, productId, variantId, quantity, label })` = `takeStock` del origen + `addStock` del destino.
- `stockIn(tx, warehouseId, keys) => Map('productId:variantId|' → quantity)`, para el POS, los conteos y la recepción.
- **Script `checks/almacenes.sql`:** un bloque `DO` que crea datos de prueba (empresa, producto, variante, dos almacenes) y lanza una excepción si algo falla:
  1. tras el llenado, total = suma;
  2. insertar, sumar y restar en filas de dos almacenes deja el total correcto;
  3. borrar una fila resta;
  4. `UPDATE products SET stock = 5` directo falla con el mensaje del disparador;
  5. `INSERT` de un producto con `stock` 0 funciona.

  Termina con `ROLLBACK` o borra lo que creó, y al final imprime `OK almacenes`.

- [ ] **Step 1: Pruebas** (con un `tx` simulado, al estilo de las pruebas puras del repo):
  - `resolveWarehouse`: elige el pedido, luego el del usuario activo, luego el Principal; rechaza uno de tránsito o de otra empresa.
  - `addStock`: llama a `create` cuando `updateMany` da 0, y reintenta tras P2002.
  - `takeStock`: `count === 0` → error 409 con el nombre del producto y del almacén.
  - `moveStock`: llama a resta y suma en orden, y no suma si la resta falla.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar. Correr `cd backend && npx prisma validate && npx prisma generate`, con una `DATABASE_URL` falsa si la pide.
- [ ] **Step 4:** Correr → PASS.
- [ ] **Step 5:** Commit `Almacenes: tablas, disparadores y servicio de existencia`.

### Task 2: Ventas por almacén

**Files:**
- Modify `backend/src/routes/invoices.js` (`takeStock`/`restoreStock` y sus 4 llamadores: crear, nota de crédito, anular, borrar), `backend/src/services/kits.js` (si `kitAvailable` necesita existencia por almacén).
- Test: ajustar `test/invoiceStock.spec.js` y `test/kitSales.spec.js` a las firmas nuevas, más los casos nuevos.

**Consumes** Tarea 1. **Produces:**
- Crear factura: `warehouse = resolveWarehouse({ requestedId: body.warehouseId })`, guarda `invoice.warehouseId` y descuenta con `warehouseStock.takeStock` en ese almacén, también para los componentes de un kit.
- `restoreStock` devuelve a `invoice.warehouseId ?? defaultWarehouse`.
- La validación del cuerpo de la factura acepta `warehouseId` opcional.
- La función local `takeStock` de `invoices.js` se elimina o pasa a envolver la del servicio. Que no quede ninguna escritura directa de `stock`.

- [ ] **Step 1: Pruebas** (puras o con `tx` simulado):
  - venta en el almacén B descuenta de B;
  - restaurar una factura sin `warehouseId` → Principal;
  - kit: los componentes salen del almacén de la factura.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con `invoiceStock.spec.js`, `kitSales.spec.js`, `voidInvoices.spec.js`, `saleCost.spec.js` y `noteSplit.spec.js`. Hacer `node --check`.
- [ ] **Step 5:** Commit `Almacenes: ventas, anulaciones y notas por almacén`.

### Task 3: Productos, compras y conteos por almacén

**Files:** Modify `backend/src/routes/products.js`, `backend/src/routes/purchaseOrders.js`, `backend/src/routes/inventoryCounts.js` y `backend/src/services/purchases.js` (si la recepción planea con la existencia). Test: casos en `test/warehouseStock.spec.js` o un archivo nuevo `test/warehouseRoutesLogic.spec.js` para la lógica pura que extraigas.

**Consumes** Tarea 1. **Produces:**
- **Productos:**
  - `POST /products` y `POST /:id/variants`: crean con `stock: 0` y luego `addStock(almacén de trabajo, stock inicial)`.
  - `POST /bulk-import`: igual, en el almacén de trabajo (o `body.warehouseId`).
  - `PUT /products/:id` y `PUT /:productId/variants/:variantId` con `stock`: diferencia = `stock − total actual` (con la fila bloqueada `FOR UPDATE`, como hoy), aplicada al almacén de trabajo con `addStock` o `takeStock`. Mensaje si falta: `Stock insuficiente en <almacén>`.
  - `PATCH /:id/stock` acepta `warehouseId` opcional, y la variante si ya la acepta.
  - Los registros de inventario siguen como hoy.
- **Lectura:**
  - `GET /products` acepta `?warehouseId=` (por defecto, el almacén de trabajo) y agrega a cada producto `warehouseStock` y a cada variante `warehouseStock`.
  - A los kits les agrega `warehouseAvailable` (calculado con `kitAvailable` sobre la existencia de ese almacén) y conserva `available` con el total.
  - `GET /products/:id` agrega `stockByWarehouse: [{ warehouseId, warehouseName, variantId, quantity }]`, solo de almacenes `normal` y del de tránsito si es ≠ 0.
  - `stock` sigue siendo el total.
- **Órdenes de compra:**
  - crear y editar aceptan `warehouseId` (validado con `resolveWarehouse`; por defecto, el de trabajo) y lo guardan;
  - la recepción suma en `order.warehouseId ?? defaultWarehouse` con `addStock`;
  - el costo promedio sigue usando el total (`products.stock` leído con la fila bloqueada antes de sumar).
- **Conteos:**
  - `POST /inventory-counts` acepta `warehouseId` (por defecto, el de trabajo);
  - el solapamiento es por almacén;
  - `systemQty` = existencia del almacén del conteo;
  - aplicar ajusta las filas de ese almacén (`addStock` o `takeStock` con la diferencia, bloqueando las filas de `warehouse_stock` en lote ordenadas por id en lugar de las de producto y variante);
  - el GET devuelve el nombre del almacén.

- [ ] **Step 1: Pruebas:** la lógica pura que extraigas (por ejemplo, la diferencia del PUT) y `planApply` con existencia de almacén (sin cambios de firma).
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con `inventoryCounts.spec.js`, `purchases.spec.js`, `purchasesFinal.spec.js`, `productModalStock.spec.jsx` y `kits.spec.js`. Hacer `node --check` de las tres rutas. Correr `grep -nE "stock: \{ (increment|decrement)|data: \{[^}]*stock" backend/src/routes` → sin resultados.
- [ ] **Step 5:** Commit `Almacenes: productos, compras y conteos por almacén`.

### Task 4: API de almacenes, sucursales y transferencias

**Files:**
- Create `backend/src/routes/warehouses.js` (sucursales y almacenes) y `backend/src/routes/stockTransfers.js`.
- Modify `backend/src/index.js`, `backend/src/routes/users.js` (asignar `warehouseId`) y las dos tablas de permisos si hace falta una entrada nueva (`'stock-transfers': ['admin', 'manager', 'supervisor']`).
- Test: lógica pura en `test/stockTransfers.spec.js`.

**Consumes** Tarea 1. **Produces:**
- `GET /api/warehouses` → `{ branches: [...], warehouses: [...sin tránsito], workWarehouseId }`.
- `POST/PUT /api/warehouses/branches` y `POST/PUT /api/warehouses`, con `isActive` para desactivar y las reglas de desactivación de la spec (respuesta 10), cada una con su mensaje en español.
- `PUT /api/users/:id` acepta `warehouseId` (admin), validado para la empresa.
- **Transferencias:**
  - `GET /api/stock-transfers` (lista), `GET /:id`, `POST /` (borrador con líneas), `PUT /:id` (solo en borrador), `POST /:id/send`, `POST /:id/receive` y `POST /:id/cancel` (borrador, admin y gerente).
  - Enviar mueve del origen al tránsito con `moveStock`, recibir del tránsito al destino; las dos operaciones son todo o nada, con el conteo bloqueado `FOR UPDATE` y el estado vuelto a revisar.
  - Número por empresa con `pg_advisory_xact_lock`.
  - Validaciones: origen ≠ destino, ninguno de tránsito, los dos de la empresa y activos al crear; líneas sin kits, con variante si el producto tiene variantes, cantidad > 0 respetando `allowFractions` (`quantityError`).
  - Registro de inventario por línea y paso.
- **Función pura** `validateTransfer({ fromId, toId, lines, productsById, warehousesById }) => string | null`.

- [ ] **Step 1: Pruebas** de `validateTransfer`: mismo almacén, tránsito, kit, falta la variante, cantidad 0, fracción no permitida, válida → null.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, junto con `permissions.spec.js`. Hacer `node --check`.
- [ ] **Step 5:** Commit `Almacenes: API de almacenes y transferencias`.

### Task 5: Pantallas de almacenes, transferencias y usuarios

**Files:**
- Create `src/components/settings/WarehousesTab.jsx` y `src/views/StockTransfersView.jsx`.
- Modify `src/views/SettingsViewSQL.jsx` (pestaña "Sucursales y almacenes" para admin y gerente), `src/views/UsersViewSQL.jsx` (selector de almacén), `src/App.jsx`, `src/hooks/useNavigationItems.js` ("Transferencias" en Gestión de Almacén, ícono `ArrowLeftRight`) y `src/api/client.js` (`warehouses` y `stockTransfers`).
- Test `test/warehousesTab.spec.jsx` y `test/stockTransfersView.spec.jsx`.

**Consumes** Tarea 4. **Produces:**
- **Pestaña de almacenes:** lista de sucursales con sus almacenes; crear y editar (nombre; sucursal: dirección y teléfono); activar y desactivar con los errores del servidor en un toast. El Principal se marca "Principal" y no se puede desactivar.
- **Transferencias:**
  - lista (número, origen → destino, estado y fecha);
  - nueva: origen, destino y líneas con buscador de productos, sin kits, con variante obligatoria si el producto tiene variantes;
  - "Enviar" y "Recibir", con confirmación;
  - "Cancelar" en borrador, para admin y gerente.
- **Usuarios:** selector "Almacén de trabajo" (activos, opción vacía = Principal).

- [ ] **Step 1: Pruebas:**
  - la pestaña lista y crea un almacén;
  - el Principal no ofrece "Desactivar";
  - una transferencia nueva manda `{ fromWarehouseId, toWarehouseId, lines }`;
  - "Enviar" llama `send`;
  - el menú tiene "Transferencias" para supervisor y no para cajero.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS. Correr el build.
- [ ] **Step 5:** Commit `Almacenes: pantallas de almacenes, transferencias y usuarios`.

### Task 6: POS, Pedidos, productos, ajuste, compras y conteos en pantalla

**Files:** Modify:
- `src/views/POSBillingOrdersView.jsx`, `src/views/pos/catalogEntries.js` y `src/views/OrdersViewSQL.jsx`;
- `src/components/modals/ProductModal.jsx`, `src/components/modals/StockModal.jsx` y `src/components/modals/VariantModal.jsx`;
- `src/components/purchases/*` (selector en el formulario de la orden) y `src/views/InventoryCountsView.jsx`.

Test: extender `test/kitEditor.spec.jsx`, `test/productModalStock.spec.jsx`, `test/purchasesView.spec.jsx` y `test/inventoryCountsView.spec.jsx`, y crear `test/posWarehouse.spec.jsx`.

**Consumes** Tareas 3 y 5. **Produces:**
- **Almacén de trabajo en la app:** se obtiene de `api.warehouses.list()` (`workWarehouseId`). Admin y gerente ven un selector en el POS y en Pedidos (almacenes activos); el cambio recarga los productos con `?warehouseId=`. Los demás roles no ven selector.
- **POS y Pedidos:** muestran y validan con `warehouseStock` (y `warehouseAvailable` en los kits), y mandan `warehouseId` al crear la venta. La venta en cola lo lleva en su cuerpo.
- **Ficha del producto:**
  - al crear, el campo "Existencia inicial" va al almacén de trabajo;
  - al editar, el campo de existencia se reemplaza por el total y la tabla `stockByWarehouse` en solo lectura, con la nota "Para cambiarla usa Ajustar stock";
  - en edición no se manda `stock`.
- **Ajustar stock:** selector de almacén (por defecto, el de trabajo), con la existencia de ese almacén visible.
- **Orden de compra:** selector "Llega a" (almacén). Se ve en el detalle de la orden.
- **Conteos:** selector de almacén al crear. El nombre del almacén se ve en la lista y en el detalle.

- [ ] **Step 1: Pruebas:**
  - POS: con `warehouseStock` 0 y `stock` total 10, no deja agregar el producto; el selector aparece para manager y no para cashier; la venta manda `warehouseId`;
  - ficha en edición: no hay campo de existencia editable y se ve el desglose;
  - ajuste: manda `warehouseId`;
  - orden de compra: manda `warehouseId`;
  - conteo nuevo: manda `warehouseId`.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con las pruebas existentes de esos archivos. Correr el build.
- [ ] **Step 5:** Commit `Almacenes: POS, productos, compras y conteos por almacén`.
