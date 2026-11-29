# Sucursales (PR B) — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Usuarios, cajas y documentos por sucursal. Un usuario asignado ve solo lo operativo de su sucursal y no ve lo financiero. Quien ve todo puede filtrar por sucursal.

**Architecture:**
- Columna `branchId` en los documentos, sellada al crear.
- Servicio `backend/src/services/branchScope.js`, del que cada ruta toma el filtro y el control de acceso.
- Middleware que corta las rutas financieras para usuarios limitados.
- En la app, un hook `useBranchScope` y un componente `BranchFilter`.

**Tech Stack:** Express 4 + Prisma 5.22 + Postgres 16 (ESM), React 19 + Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-sucursales-design.md` (incluye las respuestas al revisor)

## Global Constraints
- Todo texto visible va en español.
- Migración `20261204000000_sucursales`, escrita a mano:
  - columnas opcionales `"branchId"` (FK a `branches` ON DELETE SET NULL) en `users`, `invoices`, `cash_shifts`, `purchase_orders`, `inventory_counts` y `shipments`;
  - índice `(companyId, branchId)` en las tablas que tienen `companyId`;
  - llenado: facturas, órdenes de compra y conteos → la sucursal de su almacén, o la Principal (`branches."isDefault"`) si no tienen; turnos → la Principal; envíos → la de su factura, o la Principal; usuarios → NULL.
- **Usuario limitado** = `user.branchId != null && user.role !== 'admin' && !user.isAdmin`.
- **`branchScope(req)`** devuelve `user.branchId` si es limitado; si no, `req.query.branchId` cuando sea una sucursal de la empresa; si no, null. Para un limitado, el `branchId` de la query se ignora.
- **Otra sucursal:** pedir un documento de otra sucursal responde 404 con el mismo mensaje que hoy para "no encontrado".
- **Rutas financieras cortadas a limitados** (403 "Esta sección no está disponible para usuarios de sucursal"): todas las que usan `rolesFor` con `'finance-accounts-receivable'`, `'finance-accounts-payable'`, `'finance-expenses'`, `'finance-fiscal-management'` o `'finance-accounting'`, más `GET /inventory-counts/applied`.
- **Almacenes de un limitado:**
  - `resolveWarehouse` solo acepta los de su sucursal; otro responde 400 "Almacén no válido";
  - si no tiene almacén de trabajo, o el suyo está inactivo, se usa el primer almacén `normal` activo de su sucursal (por `name`);
  - si no hay ninguno, 400 "Tu sucursal no tiene un almacén activo".
- **Existencia que ve un limitado:** la suma de los almacenes `normal` de su sucursal (sin el tránsito), por producto y por variante. Va en `stock` de `GET /products` y `/products/:id`, y en su `stockByWarehouse` solo salen sus almacenes. Quien ve todo sigue recibiendo el total.
- **Línea de impresión:** `Sucursal: <nombre> — <dirección> — <teléfono>` (las partes vacías se omiten). Solo sale si hay más de una sucursal activa.
- **Permisos de transferencias para limitados:** enviar y cancelar solo si el origen es de su sucursal; recibir solo si el destino es de su sucursal.
- **Pruebas por archivo:** `NODE_OPTIONS=--localstorage-file=$TEMP/ls.json npx vitest run <archivo>`. Build: `npx -y node@22 node_modules/vite/bin/vite.js build`.
- Commits con rutas explícitas. Las rutas no tienen prueba contra base de datos: la lógica va en funciones puras con prueba.

## Review Focus
1. Un gerente de la sucursal B pide por URL directa una factura, un turno, una orden, un conteo o un envío de la sucursal A → 404. Pide una lista con `?branchId=A` → recibe solo B. → Tareas 1 y 2.
2. Un gerente limitado llama a una ruta de gastos, cuentas por cobrar o pagar, 606/607, e-CF o contabilidad → 403. El menú no las muestra. → Tareas 1 y 4.
3. Al desplegar, todos los usuarios existentes siguen viendo todo (`branchId` NULL). → Tarea 1 (migración).
4. Un cajero de B vende sin almacén asignado → usa el primer almacén activo de B, nunca el Principal de A. → Tarea 1.
5. Con una sola sucursal activa, el ticket queda igual que hoy (sin la línea de sucursal). → Tarea 4.

---

### Task 1: Migración, alcance de sucursal y reglas de usuario

**Files:**
- Modify `backend/prisma/schema.prisma`, `backend/src/services/warehouseStock.js` (`resolveWarehouse`), `backend/src/middleware/auth.js` (cargar `branchId`, `isAdmin`), `backend/src/routes/users.js`, `backend/src/routes/warehouses.js` (bloqueos), `backend/src/routes/settings.js` (validar el `branchId` de las cajas) y `backend/src/routes/auth.js` (`/me` devuelve `branchId`).
- Modify cada ruta financiera de Global Constraints (agregar el middleware).
- Create `backend/prisma/migrations/20261204000000_sucursales/migration.sql` y `backend/src/services/branchScope.js`.
- Test `test/branchScope.spec.js`, y ajustar `test/warehouseStock.spec.js`.

**Produces** (`branchScope.js`):
- `isLimited(user) => boolean`.
- `branchScope(req, tx?) => Promise<string|null>`: valida el `?branchId=` de quien ve todo contra la empresa.
- `scopeWhere(scope, field = 'branchId') => object`: `{}` o `{ [field]: scope }`.
- `assertInScope(doc, scope)`: lanza 404 si `scope && doc.branchId !== scope`.
- `denyLimited`: middleware que responde 403 a un limitado.
- `branchOfWarehouse(tx, warehouseId) => branchId`.
- `workWarehouseForBranch(tx, companyId, branchId)`.

**Otros cambios:**
- **Usuarios** (`PUT`/`POST /users`): aceptan `branchId` (sucursal activa de la empresa, o null). Si el almacén de trabajo no es de la sucursal nueva, se pone en NULL. Un `warehouseId` de otra sucursal responde 400.
- **Bloqueos de desactivación de una sucursal:** usuarios asignados ("tiene N usuarios asignados") y turnos abiertos ("tiene turnos de caja abiertos").
- **`settings.cash.registers[].branchId`:** al guardar, cada uno debe ser una sucursal activa de la empresa, o faltar.

- [ ] **Step 1: Pruebas:**
  - `isLimited` (admin con sucursal → false; manager con sucursal → true; `isAdmin` → false; sin sucursal → false);
  - `branchScope` (limitado ignora la query; quien ve todo con un `?branchId` válido lo usa; con uno ajeno → null);
  - `assertInScope` (404 de otra sucursal; ok sin alcance);
  - `denyLimited` (403 / next);
  - `resolveWarehouse` para limitado: rechaza otra sucursal, cae al primer almacén activo de su sucursal, y da 400 si su sucursal no tiene ninguno.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar. Correr `cd backend && npx prisma validate && npx prisma generate`, con una `DATABASE_URL` falsa si la pide.
- [ ] **Step 4:** Correr → PASS, con `warehouseStock.spec.js` y `permissions.spec.js`. Hacer `node --check` de cada ruta tocada.
- [ ] **Step 5:** Commit `Sucursales: migración, alcance y reglas de usuario`.

### Task 2: Ventas, caja y envíos por sucursal

**Files:** Modify `backend/src/routes/invoices.js`, `backend/src/routes/shifts.js` y `backend/src/routes/shipments.js`. Test: casos puros en `test/branchScope.spec.js` o un archivo nuevo `test/branchDocs.spec.js`.

**Consumes** Tarea 1. **Produces:**
- **Facturas:**
  - crear: `branchId = branchOfWarehouse(almacén resuelto)`;
  - `GET /` y `/credit-notes` filtran con `scopeWhere` (las notas, por `invoice.branchId`);
  - `GET /:id` y toda acción sobre una factura (cobrar, anular, nota, borrar, reenviar, recordatorios) usan `assertInScope`;
  - las respuestas incluyen `branch { id, name, address, phone }`.
- **Turnos:**
  - abrir: `branchId` = la sucursal de la caja (`settings.cash.registers`; sin `branchId`, la Principal) o, sin caja, la del usuario (o la Principal);
  - un limitado solo abre cajas de su sucursal; listas, actual, cerrar, movimientos y cierre diario filtran o controlan con el alcance.
- **Envíos:** crear sella la sucursal de su factura; lista y acciones con el alcance.

- [ ] **Step 1: Pruebas:** la lógica pura que extraigas (por ejemplo, `registerBranch(settings, registerId, defaultBranchId)` y la sucursal de un turno nuevo).
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con `invoiceStock.spec.js`, `voidInvoices.spec.js` y `noteSplit.spec.js`. Hacer `node --check`.
- [ ] **Step 5:** Commit `Sucursales: ventas, caja y envíos por sucursal`.

### Task 3: Compras, conteos, transferencias, almacenes y existencia por sucursal

**Files:** Modify `backend/src/routes/purchaseOrders.js`, `backend/src/routes/inventoryCounts.js`, `backend/src/routes/stockTransfers.js`, `backend/src/routes/warehouses.js` (`GET /` para limitados) y `backend/src/routes/products.js` (existencia por sucursal). Test: casos puros (por ejemplo `branchStock(rows, warehouseIdsOfBranch)` y `canTransferAction(user, transfer, action)`) en `test/branchDocs.spec.js`.

**Consumes** Tarea 1. **Produces:**
- **Órdenes de compra y conteos:** se sellan con la sucursal de su almacén al crearlos; al editar una orden y cambiar el almacén, se vuelven a sellar. Las listas filtran con el alcance y el detalle y las acciones usan `assertInScope`.
- **Transferencias:**
  - un limitado ve las que tienen origen o destino en su sucursal;
  - solo crea desde un almacén propio, con cualquier destino;
  - las acciones siguen la regla de Global Constraints.
- **`GET /warehouses`:** un limitado recibe solo su sucursal y sus almacenes, más `allWarehouses` (`id`, `name`, `branchName`, activos y normales) para elegir el destino de una transferencia. `workWarehouseId` sale de la regla de Global Constraints.
- **`GET /products` y `/products/:id`:** para un limitado, `stock` (y `stock` de cada variante) = suma de sus almacenes normales, y `stockByWarehouse` solo trae los suyos. `available` de los kits se calcula con esa suma. Con `?branchId=`, quien ve todo puede pedir la vista de una sucursal (mismo cálculo).

- [ ] **Step 1: Pruebas:**
  - `branchStock` suma solo los almacenes de la sucursal y deja fuera el tránsito;
  - `canTransferAction`: enviar o cancelar exige el origen propio, recibir exige el destino propio, y quien ve todo siempre puede.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con `stockTransfers.spec.js`, `inventoryCounts.spec.js`, `purchases*.spec.js` y `kits.spec.js`. Hacer `node --check`.
- [ ] **Step 5:** Commit `Sucursales: compras, conteos, transferencias y existencia por sucursal`.

### Task 4: Usuarios, cajas, menú e impresión (app)

**Files:**
- Modify `src/components/modals/UserModal.jsx` (selector "Sucursal": Todas o cada sucursal activa; el almacén de trabajo se limita a la sucursal elegida), `src/views/SettingsViewSQL.jsx` (sucursal en cada caja), `src/hooks/useNavigationItems.js` y `src/utils/permissions.js` (ocultar las pantallas financieras a limitados).
- Create `src/hooks/useBranchScope.js` (`isLimited`, `branchId` y lista de sucursales).
- Modify la impresión: `src/utils/escposGenerator.js`, `src/utils/pdfGenerator.js`, el ticket HTML (búscalo con grep `ticket`) y `src/components/ShipmentLabel.jsx` (línea de sucursal).
- Test: `test/userModalBranch.spec.jsx` y `test/branchPrint.spec.js`.

**Consumes** Tareas 1 a 3 (`/auth/me` con `branchId`; facturas con `branch`).

- [ ] **Step 1: Pruebas:**
  - UserModal manda `branchId` y limita los almacenes a esa sucursal;
  - el menú de un manager limitado no tiene las pantallas financieras y el de uno sin sucursal sí;
  - la línea de impresión sale con 2 sucursales activas y no sale con 1, en ESC/POS y en PDF (las funciones puras que generan el texto).
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con las pruebas existentes de esos archivos. Correr el build.
- [ ] **Step 5:** Commit `Sucursales: usuarios, cajas, menú e impresión`.

### Task 5: Filtro por sucursal y pantallas limitadas (app)

**Files:**
- Create `src/components/ui/BranchFilter.jsx`: selector "Sucursal: Todas | …". Recuerda la elección por pantalla en localStorage, con try/catch. No se muestra a limitados ni con una sola sucursal activa.
- Modify `src/views/InvoicesViewSQL.jsx`, `src/views/ReportsViewSQL.jsx`, `src/views/ShiftsViewSQL.jsx`, `src/views/PurchasesView.jsx`, `src/views/InventoryCountsView.jsx`, `src/views/StockTransfersView.jsx`, `src/views/DashboardViewSQL.jsx` y `src/views/ShipmentsViewSQL.jsx`: pasan `?branchId=` a sus pedidos.
- Para limitados:
  - **DashboardViewSQL:** oculta las tarjetas de cuentas por cobrar, gastos y utilidad;
  - **ReportsViewSQL:** oculta las pestañas de utilidad, impuestos y antigüedad de cuentas por cobrar;
  - **StockTransfersView:** el destino se elige de `allWarehouses`.
- Test `test/branchFilter.spec.jsx` y casos en las pruebas existentes de Dashboard y Reports.

**Consumes** Tareas 2 a 4.

- [ ] **Step 1: Pruebas:**
  - `BranchFilter` recuerda la elección y no aparece para un limitado ni con 1 sucursal;
  - Facturas pide `?branchId=` al elegir;
  - el dashboard de un limitado no muestra "Cuentas por cobrar" ni "Gastos";
  - los reportes de un limitado no tienen la pestaña de utilidad.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, con las pruebas existentes de esas pantallas. Correr el build.
- [ ] **Step 5:** Commit `Sucursales: filtro por sucursal y pantallas limitadas`.
