# Conteos cíclicos — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Contar a ciegas una parte del inventario, revisar las diferencias valoradas al costo promedio y aplicarlas con su asiento. Antes, hacer seguro el ajuste manual de existencia.

**Architecture:**
- Módulo puro `backend/src/services/inventoryCounts.js` con las reglas: armar las líneas, enmascarar a ciegas, planear la aplicación y los totales.
- Rutas en `backend/src/routes/inventoryCounts.js` y tablas `inventory_counts` / `inventory_count_lines`.
- La contabilidad (calculada en la app) agrega el asiento de cada conteo aplicado a partir de los totales guardados.

**Tech Stack:** Express 4 + Prisma 5.22 + Postgres 16 (ESM), React 19 + Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-conteos-ciclicos-design.md` (incluye las respuestas al revisor)

## Global Constraints
- Todo texto visible va en español.
- Migración `20261202000000_conteos`, que solo agrega las dos tablas de la sección "Datos" de la spec, con los nombres y tipos exactos de ahí.
- Estados exactos: `abierto`, `en_revision`, `aplicado`, `cancelado`.
- Motivo del registro de inventario: `Conteo #N`, o `Conteo #N – <nombre de la variante>`, con `referenceType: 'inventoryCount'` y `referenceId` = id del conteo.
- Cuenta nueva: `INVENTORY_SHRINKAGE: { code: '5107', name: 'Faltantes de inventario', type: 'gasto' }`.
- Permisos:
  - ver, crear, contar y cerrar: `rolesFor('products')`;
  - ver diferencias, reabrir, aplicar y cancelar: `'admin', 'manager'`;
  - lista de conteos aplicados para la contabilidad: `rolesFor('finance-accounting', 'products')`.
- Los kits nunca entran a un conteo. Un producto con variantes entra como una línea por variante y se ajusta en `ProductVariant.stock`, con el costo `Product.costPrice`.
- Cantidades con `roundQty` de `backend/src/services/units.js`. Dinero con 2 decimales y costo unitario con 4.
- Pruebas por archivo: `NODE_OPTIONS=--localstorage-file=$TEMP/ls.json npx vitest run <archivo>`. Build: `npx -y node@22 node_modules/vite/bin/vite.js build`.
- Commits con rutas explícitas (nunca `git add -A`). Las rutas no tienen prueba contra base de datos: la lógica va en funciones puras con prueba, y las rutas pasan `node --check`.

## Review Focus
1. Se cuenta un producto en 8 (sistema 10), luego se vende 1 y se aplica: la existencia queda en 7 (actual 9 + diferencia −2). → Tarea 2 (`planApply`).
2. Se aplica un conteo donde una línea dejaría la existencia negativa: no se aplica ninguna línea y el mensaje nombra el producto. → Tareas 2 y 3.
3. Un supervisor pide un conteo `abierto` o `en_revision`: la respuesta no trae `systemQty`, `difference` ni valores. → Tarea 2 (`maskCount`).
4. Se crea un conteo con un producto que ya está en otro conteo sin terminar: se rechaza con "N productos ya están en el Conteo #M". → Tareas 2 y 3.
5. Se edita el precio de un producto en la ficha mientras se vende: la existencia no vuelve al valor que tenía al abrir la ficha. → Tarea 1.

---

### Task 1: Ajuste manual seguro

**Files:** Modify `backend/src/routes/products.js` (`PATCH /:id/stock` y `PUT /:id`), `src/components/modals/ProductModal.jsx`. Test `test/productModalStock.spec.jsx`.

**Produces:**
- **`PATCH /:id/stock`:** en una transacción interactiva:
  - salida: `updateMany` con `{ id, companyId, stock: { gte: qty } }` y `decrement`; si `count === 0`, responde 400 "Stock insuficiente";
  - entrada: `increment`;
  - luego lee la existencia nueva y crea el registro con `previousStock = nueva ∓ qty`, redondeado con `roundQty`.
  - Se mantienen las validaciones actuales (kit, `quantityError`, 404) y la respuesta.
- **`PUT /:id`:** si `data.stock !== undefined`, dentro de la transacción hace `SELECT id FROM products WHERE id = … AND "companyId" = … FOR UPDATE`, vuelve a leer `stock` y usa ese valor (no `existing.stock`) para decidir si registra el ajuste y con qué `previousStock`.
- **`ProductModal`:** al editar un producto existente, `stock` solo va en el cuerpo si el usuario cambió el campo respecto al valor con que abrió la ficha. Un producto nuevo siempre lo manda. Se mantiene la regla actual de kit nuevo con `stock = 0`.

- [ ] **Step 1: Pruebas** (render de `ProductModal` con `onSave` simulado, como `test/kitEditor.spec.jsx`):
  - editar un producto con existencia 10 cambiando solo el nombre → `onSave` recibe un objeto sin la llave `stock`;
  - editar cambiando la existencia a 12 → `stock: 12`;
  - producto nuevo → trae `stock`.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, junto con `test/kitEditor.spec.jsx`. Hacer `node --check backend/src/routes/products.js`.
- [ ] **Step 5:** Commit `Inventario: ajuste manual sin pisar movimientos simultáneos`.

### Task 2: Migración y módulo puro `inventoryCounts.js`

**Files:**
- Modify `backend/prisma/schema.prisma`.
- Create `backend/prisma/migrations/20261202000000_conteos/migration.sql` y `backend/src/services/inventoryCounts.js`.
- Test `test/inventoryCounts.spec.js`.

**Produces:**
- `countLinesFor(products, scope) => [{ productId, variantId|null }]`.
  - `products` = `[{ id, isKit, status, categoryId, variants: [{ id }] }]`; `scope` = `{ type: 'todos'|'categoria'|'productos', categoryId?, productIds? }`.
  - Omite los kits y los inactivos (`status !== 'active'`). Un producto con variantes da una línea por variante.
  - Lanza `Error('El conteo no tiene productos')` si queda vacío.
- `overlapError(newLines, openLines) => string|null`.
  - `openLines` = `[{ productId, variantId, countNumber }]` de los conteos `abierto`/`en_revision`.
  - Devuelve `"N productos ya están en el Conteo #M"`, donde N son las líneas repetidas y M el número menor.
- `maskCount(count, role) => count`.
  - Si `status === 'abierto'`, o si `status === 'en_revision'` y el rol no es `admin`/`manager`, quita de cada línea `systemQty`, `difference`, `unitCost` y `value`, y del conteo `shortageValue` y `surplusValue`.
- `reviewLines(lines, costByProduct) => { lines: [...lines con difference, unitCost, value, noCost], uncounted: [...], shortageValue, surplusValue }`.
  - `difference = roundQty(countedQty − systemQty)`; `value = round2(difference × unitCost)`.
  - `noCost = unitCost === 0`. Las líneas con `countedQty == null` van a `uncounted`.
  - `shortageValue` = suma de |value| de las negativas; `surplusValue` = suma de las positivas.
- `planApply(lines, currentByKey, costByProduct) => { updates: [{ productId, variantId, previous, next, difference, unitCost }], shortageValue, surplusValue }`.
  - La llave es `productId:variantId|''`. `next = roundQty(actual + difference)`.
  - Omite las líneas sin contar o con diferencia 0.
  - Si alguna `next < 0`, lanza `Error('«<nombre>» quedaría en negativo; vuelve a contarlo')`. El nombre viene en la línea (`line.name`).

- [ ] **Step 1: Pruebas.**
  - `countLinesFor`: kit omitido; inactivo omitido; producto con 2 variantes → 2 líneas; alcance `categoria` filtra; alcance `productos` filtra; vacío → error.
  - `overlapError`: sin repetidas → null; 2 repetidas en los conteos #3 y #5 → `"2 productos ya están en el Conteo #3"`.
  - `maskCount`: abierto + admin → sin `systemQty`; en_revision + supervisor → sin `systemQty`; en_revision + manager → con `systemQty`.
  - `reviewLines`: contado 8, sistema 10, costo 12.5 → diferencia −2, valor −25, faltantes 25; una línea sin contar va a `uncounted`; costo 0 → `noCost: true`.
  - `planApply`:
    - contado 8, sistema 10, actual 9 → `next` 7;
    - actual 1 con diferencia −2 → error con el nombre;
    - diferencia 0 → sin update;
    - fracciones: 1.25 − 1.5 sobre actual 3 → 2.75.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar. Correr `cd backend && npx prisma validate && npx prisma generate`; si lo pide, usar una `DATABASE_URL` falsa.
- [ ] **Step 4:** Correr → PASS.
- [ ] **Step 5:** Commit `Conteos: migración y reglas`.

### Task 3: Rutas de conteos (servidor)

**Files:**
- Create `backend/src/routes/inventoryCounts.js`.
- Modify `backend/src/index.js` (montar en `/api/inventory-counts`), `backend/src/permissions.js` y `src/utils/permissions.js` (agregar `'inventory-counts': ['admin', 'manager', 'supervisor']` en las dos).
- Test: extender `test/permissions.spec.js` si compara las tablas; si no, nada nuevo.

**Interfaces:** Consumes Tarea 2. Produces:
- `GET /` → lista sin líneas (`id, number, name, status, createdAt, appliedAt`, líneas contadas/total), más reciente primero.
- `GET /applied` → conteos `aplicado` con `id, number, name, appliedAt, shortageValue, surplusValue`. Permiso: `rolesFor('finance-accounting', 'products')`.
- `GET /:id` → conteo con líneas (nombre, código, código de barras, unidad, `allowFractions`, nombre de la variante), pasado por `maskCount`. En `en_revision`, para admin y gerente, con `reviewLines` usando el `costPrice` actual.
- `POST /` `{ name, scope }` → crea con `countLinesFor` y `overlapError` dentro de una transacción.
  - Número = máximo + 1 por empresa, con `pg_advisory_xact_lock` sobre la empresa antes de leer el máximo.
  - Productos de la empresa con `isKit: false`.
- `PATCH /:id/lines/:lineId` `{ countedQty }` (número ≥ 0, o `null` para borrar) → solo en `abierto`.
  - Valida con `quantityError` y el `allowFractions` del producto.
  - Guarda `systemQty` = existencia actual del producto o la variante leída en la misma transacción, más `countedById` y `countedAt`.
  - Con `null`, borra `countedQty` y `systemQty`. Responde la línea enmascarada.
- `POST /:id/close` (abierto → en_revision).
- `POST /:id/reopen` (en_revision → abierto, admin y gerente).
- `POST /:id/cancel` (abierto o en_revision → cancelado, admin y gerente).
- `POST /:id/apply` (en_revision → aplicado, admin y gerente), en una transacción:
  1. bloquea el conteo (`FOR UPDATE`) y verifica el estado;
  2. bloquea cada fila de producto o variante a ajustar, en orden por id;
  3. lee la existencia actual y el `costPrice`, y llama a `planApply`;
  4. actualiza las existencias, crea los registros de inventario (tipo `entrada` si la diferencia es > 0, si no `salida`) y guarda `unitCost` y `difference` por línea;
  5. guarda en el conteo `shortageValue`, `surplusValue`, `appliedById`, `appliedAt` y `status`.

  Los errores de `planApply` responden 400 con su mensaje.
- Estado incorrecto en cualquier acción → 409 "El conteo ya no está <estado esperado>".
- Todo filtra por `req.companyId`.

- [ ] **Step 1: Pruebas:** que las dos tablas de permisos tengan `inventory-counts` igual (si `test/permissions.spec.js` ya compara las tablas, basta correrlo).
- [ ] **Step 2:** Implementar.
- [ ] **Step 3:** Correr `test/permissions.spec.js` y `test/inventoryCounts.spec.js` → PASS. Hacer `node --check` de la ruta nueva y de `index.js`.
- [ ] **Step 4:** Commit `Conteos: rutas del servidor`.

### Task 4: Asiento contable

**Files:** Modify `src/utils/chartOfAccounts.js`, `src/views/AccountingViewSQL.jsx`, `src/api/client.js` (agregar `inventoryCounts` con `list`, `get`, `create`, `count(id, lineId, countedQty)`, `close`, `reopen`, `cancel`, `apply`, `applied`). Test: agregar casos al archivo de pruebas de `chartOfAccounts` (búscalo con `grep -l generateAllJournalEntries test/`) o crear `test/inventoryCountJournal.spec.js`.

**Produces:**
- `ACCOUNTS.INVENTORY_SHRINKAGE` (ver Global Constraints).
- `inventoryCountToJournalEntries(count)`, con fecha `appliedAt`, `ref` `Conteo #N`, `sourceType 'inventoryCount'` y `sourceId` = id:
  - faltantes > 0: débito 5107 y crédito 1103;
  - sobrantes > 0: débito 1103 y crédito 5107;
  - ambos en 0: `[]`.
- `generateAllJournalEntries({ …, inventoryCounts = [] })` los incluye.
- `AccountingViewSQL` pide `api.inventoryCounts.applied()`, igual que las notas de crédito. Si falla, avisa "No se pudieron cargar los conteos de inventario; el diario puede estar incompleto."

- [ ] **Step 1: Pruebas:**
  - faltantes 25 y sobrantes 10 → 4 asientos que cuadran (débitos = créditos), con las cuentas correctas;
  - ambos 0 → `[]`;
  - `generateAllJournalEntries` con un conteo → incluye sus asientos.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS, junto con las pruebas existentes de contabilidad.
- [ ] **Step 5:** Commit `Conteos: asiento de faltantes y sobrantes`.

### Task 5: Pantalla de conteos

**Files:**
- Create `src/views/InventoryCountsView.jsx`.
- Modify `src/App.jsx` (caso `'inventory-counts'`) y `src/hooks/useNavigationItems.js` (hijo de "Gestión de Almacén" después de "Inventario de Productos": `{ id: 'inventory-counts', label: 'Conteos de inventario', icon: ClipboardList }`).
- Test `test/inventoryCountsView.spec.jsx`.

**Interfaces:** Consumes la Tarea 4 (`api.inventoryCounts`) y la API de la Tarea 3. Usa los componentes de `src/components/ui/`.

**Produces:**
- **Lista:** número, nombre, estado ("Abierto", "En revisión", "Aplicado", "Cancelado"), avance "contados/total" y botón "Nuevo conteo".
- **Nuevo conteo:** nombre y alcance: todos, una categoría (selector) o productos (buscador con varios). Errores del servidor en un toast.
- **Conteo abierto:**
  - buscador por nombre, código o código de barras; Enter con un código exacto lleva el foco a esa línea;
  - por línea: nombre, variante, unidad y campo de cantidad (`step` según `allowFractions`), que se guarda al salir del campo o con Enter;
  - no se muestra la existencia del sistema;
  - botones "Imprimir hoja" y "Cerrar conteo" (con confirmación si hay líneas sin contar: "Hay N productos sin contar; no se ajustarán").
- **En revisión:**
  - admin y gerente ven la tabla sistema / contado / diferencia / valor, con la etiqueta "Sin costo" donde aplique;
  - totales "Faltantes" y "Sobrantes", y una sección "Sin contar";
  - botones "Aplicar conteo" (confirmación con los totales), "Volver a abrir" y "Cancelar conteo";
  - un supervisor ve "En revisión: un gerente o administrador lo aplicará" sin números.
- **Aplicado:** lo mismo en solo lectura, con quién lo aplicó y cuándo.
- **Hoja imprimible:** `window.print()` sobre una vista con producto, código, unidad y una casilla vacía. Usa el patrón de impresión que ya tenga el proyecto, si hay uno.
- **Ancho de teléfono:** una columna, con un campo de cantidad grande y sin desbordar.

- [ ] **Step 1: Pruebas** (con `api.inventoryCounts` simulado):
  - conteo abierto → no aparece el texto de la existencia del sistema, y escribir 8 + Enter llama `count(id, lineId, 8)`;
  - en revisión con rol manager → se ven la diferencia y el total de faltantes; con rol supervisor → no se ven;
  - "Aplicar conteo" confirma y llama `apply`;
  - el menú tiene "Conteos de inventario" para supervisor y no para cajero.
- [ ] **Step 2:** Correr → falla.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS. Correr el build.
- [ ] **Step 5:** Commit `Conteos: pantalla`.
